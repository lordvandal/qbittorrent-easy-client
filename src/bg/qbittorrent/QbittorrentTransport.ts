import ErrorWithCode from '../../tools/ErrorWithCode';
import fetchWithTimeout from '../../tools/fetchWithTimeout';
import { FETCH_TIMEOUT } from '../../constants';
import type { TransmissionResponse } from '../TransmissionTransport';
import type { RpcTransport } from '../rpcTransport';
import {
  hashToId,
  isUnregistered,
  parseTrackerList,
  splitTags,
  SPEED_UNIT,
  toPreferences,
  toSessionSettings,
  toTrackerList,
  toTrackerStats,
  toTransmissionFiles,
  toTransmissionPeers,
  toTransmissionTorrent,
  type QbFile,
  type QbPeer,
  type QbTorrent,
  type QbTracker,
} from './mapping';
import {
  findName,
  listTorrentFiles,
  magnetInfo,
  torrentInfoHash,
  type TorrentFile,
} from '../../tools/infoHash';
import { announceHost } from '../../tools/seedTimeRules';
import { installOriginFix, removeOriginFix } from './originFix';

interface TransportConfig {
  authenticationRequired: boolean;
  login: string;
  password: string;
}

interface TransportOptions {
  url: string;
  getConfig: () => TransportConfig;
  onConnected: () => void;
  onTokenRefresh?: (method: string) => void;
}

type Args = Record<string, unknown>;

interface ApiRequest {
  method?: 'GET' | 'POST';
  query?: Record<string, string>;
  form?: Record<string, string>;
  body?: FormData;
  timeoutMs?: number;
  /** The answer is a file, not text */
  binary?: boolean;
}

interface ApiAnswer {
  status: number;
  text: string;
  bytes?: ArrayBuffer;
}

/** Fields of torrent-get that only /torrents/properties can answer */
const PROPERTY_FIELDS = new Set([
  'comment',
  'creator',
  'dateCreated',
  'pieceCount',
  'pieceSize',
  'corruptEver',
  'desiredAvailable',
  'secondsDownloading',
  'webseeds',
  'peer-limit',
]);

/** Fields of torrent-get that need the torrent's own tracker list */
const TRACKER_FIELDS = new Set(['trackerList']);

const RETRY_DELAY = 1000;

/**
 * What a speed limit starts at when it is switched on for the first time, in
 * KiB/s: with 0, which is "none" to qBittorrent, the switch went off again
 */
const FIRST_LIMIT = 1024;
const DEFAULT_PEER_PORT = 6881;

/** Torrents whose trackers are read in one poll, to learn why they fail */
const TRACKERS_PER_POLL = 10;
const TRACKER_WORDS_TTL = 15 * 60 * 1000;

function httpError(status: number, statusText: string): ErrorWithCode & { status: number } {
  const error = new ErrorWithCode(
    `${status}: ${statusText}`,
    'RESPONSE_IS_NOT_OK'
  ) as ErrorWithCode & {
    status: number;
    statusText: string;
  };
  error.status = status;
  error.statusText = statusText;
  return error;
}

function refused(message: string): ErrorWithCode {
  // The code the services read as "the server answered, and said no"
  return new ErrorWithCode(message, 'TRANSMISSION_ERROR');
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function versionAtLeast(version: string, minimum: string): boolean {
  const a = version.replace(/^v/, '').split('.').map(Number);
  const b = minimum.split('.').map(Number);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i] || 0;
    const y = b[i] || 0;
    if (x !== y) return x > y;
  }
  return true;
}

/** The global share limits: session keys, qBittorrent's preference, a first value */
const SHARE_LIMITS = [
  { key: 'seedRatioLimit', switchKey: 'seedRatioLimited', pref: 'max_ratio', fallback: 2 },
  {
    key: 'idle-seeding-limit',
    switchKey: 'idle-seeding-limit-enabled',
    pref: 'max_inactive_seeding_time',
    fallback: 30,
  },
  {
    key: 'qbt-seeding-time-limit',
    switchKey: 'qbt-seeding-time-limit-enabled',
    pref: 'max_seeding_time',
    fallback: 1440,
  },
] as const;

/**
 * Speaks qBittorrent's WebUI API (v2) while answering the Transmission RPC
 * requests the rest of the add-on sends.
 *
 * Every service of the add-on builds Transmission requests and reads
 * Transmission answers. Translating at this single point keeps all of them,
 * and the whole interface, unchanged.
 */
class QbittorrentTransport implements RpcTransport {
  /** The base address of the WebUI, without a trailing slash */
  url: string;
  rpcVersion = 0;
  /** Unused: Transmission's session id has no qBittorrent counterpart */
  token: string | null = null;

  private getConfig: () => TransportConfig;
  private onConnected: () => void;

  /** The last full list, by hash: ids, tags and limits are read from it */
  private torrents = new Map<string, QbTorrent>();
  private hashById = new Map<number, string>();
  /** The ids of the last list sent, to report what was removed since */

  private loginPromise: Promise<void> | null = null;
  private webApiVersion: string | null = null;

  /** /sync/maindata is incremental: its rid and what was built from it */
  private syncRid = 0;
  private serverState: Record<string, unknown> = {};
  private categories: Record<string, { name?: string; savePath?: string }> = {};
  /** Whether the cache holds a full list yet */
  private synced = false;
  private syncing: Promise<void> | null = null;
  /** Announce URLs and the torrents on each, as /sync/maindata gives them */
  private trackers = new Map<string, string[]>();
  /** What the trackers of a torrent in error said, and when it was asked */
  private trackerWords = new Map<string, { at: number; unregistered: boolean }>();
  private askingTrackers = false;
  /** Torrents changed or removed since the list was last read */
  private changed = new Set<string>();
  private gone = new Set<string>();

  /**
   * qBittorrent has no switch for a speed limit, only a value where 0 means
   * none. Transmission keeps both, so the value of a switched-off limit is
   * remembered here, in kB/s.
   */
  /** The global share limits' last values and switches, by session key */
  private shareLimits = new Map<string, number>();
  private shareLimitsOn = new Map<string, boolean>();
  private limits = {
    down: { value: FIRST_LIMIT, enabled: false },
    up: { value: FIRST_LIMIT, enabled: false },
  };
  /** A random port is port 0 to qBittorrent, which forgets the one before */
  private peerPort = DEFAULT_PEER_PORT;

  constructor(options: TransportOptions) {
    this.url = options.url.replace(/\/+$/, '');
    this.getConfig = options.getConfig;
    this.onConnected = options.onConnected;
    if (this.url) installOriginFix(this.url);
  }

  destroy(): void {
    removeOriginFix();
  }

  // ---------------------------------------------------------------- HTTP

  private authMode(): 'none' | 'key' | 'login' {
    const config = this.getConfig();
    if (!config.authenticationRequired || !config.password) return 'none';
    // An API key needs no user name: leaving it empty is how one is given
    return config.login.trim() === '' ? 'key' : 'login';
  }

  private async rawRequest(path: string, request: ApiRequest = {}): Promise<ApiAnswer> {
    const method = request.method ?? (request.form || request.body ? 'POST' : 'GET');
    const query = request.query ? `?${new URLSearchParams(request.query).toString()}` : '';
    const headers: Record<string, string> = {};
    let body: BodyInit | undefined;
    if (request.form) {
      headers['Content-Type'] = 'application/x-www-form-urlencoded';
      body = new URLSearchParams(request.form).toString();
    } else if (request.body) {
      body = request.body;
    }
    const mode = this.authMode();
    if (mode === 'key') headers.Authorization = `Bearer ${this.getConfig().password}`;

    return fetchWithTimeout(
      `${this.url}/api/v2/${path}${query}`,
      {
        method,
        headers,
        body,
        credentials: mode === 'key' ? 'omit' : 'include',
        redirect: 'manual',
      },
      request.timeoutMs ?? FETCH_TIMEOUT,
      async (response) =>
        request.binary && response.ok
          ? { status: response.status, text: '', bytes: await response.arrayBuffer() }
          : { status: response.status, text: await response.text() }
    );
  }

  private async login(): Promise<void> {
    if (!this.loginPromise) {
      const { login, password } = this.getConfig();
      this.loginPromise = this.rawRequest('auth/login', { form: { username: login, password } })
        .then((answer) => {
          if (answer.status === 403) throw httpError(403, 'Forbidden: too many failed logins');
          // 5.2 and later answer 204; earlier versions 200 with "Ok."
          const ok =
            answer.status === 204 || (answer.status === 200 && /^ok/i.test(answer.text.trim()));
          if (!ok) throw httpError(401, 'Wrong user name or password');
        })
        .finally(() => {
          this.loginPromise = null;
        });
    }
    return this.loginPromise;
  }

  /**
   * One API call: signs in again once when the session cookie expired, and
   * retries a read once after a network failure.
   */
  private async api(path: string, request: ApiRequest = {}): Promise<string> {
    return (await this.ask(path, request)).text;
  }

  private async ask(path: string, request: ApiRequest): Promise<ApiAnswer> {
    const isRead = (request.method ?? (request.form || request.body ? 'POST' : 'GET')) === 'GET';
    let answer: ApiAnswer;
    try {
      answer = await this.rawRequest(path, request);
    } catch (err) {
      if (!isRead || !(err instanceof TypeError)) throw err;
      await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY));
      answer = await this.rawRequest(path, request);
    }

    if (answer.status === 403 && this.authMode() === 'login') {
      await this.login();
      answer = await this.rawRequest(path, request);
    }

    if (answer.status >= 200 && answer.status < 300) {
      this.onConnected();
      return answer;
    }
    // Each says which call failed and why, in words: the pages show the
    // message as it is, and "Error" alone sent nobody anywhere
    const where = `/api/v2/${path}`;
    if (answer.status === 403) {
      throw httpError(403, `Forbidden: not signed in, or the API key is wrong (${where})`);
    }
    if (answer.status === 401) {
      throw httpError(
        401,
        `Unauthorized: qBittorrent refused the request, check the API key, Host header validation and CSRF protection (${where})`
      );
    }
    if (answer.status === 404) {
      throw httpError(404, `Not Found: this qBittorrent has no ${where}`);
    }
    if (answer.status === 409 || answer.status === 400 || answer.status === 415) {
      throw refused(
        `${answer.text.trim() || `qBittorrent refused the request (${answer.status})`} (${where})`
      );
    }
    throw httpError(answer.status, `${answer.text.trim() || 'Error'} (${where})`);
  }

  private async json<T>(path: string, request: ApiRequest = {}): Promise<T> {
    const text = await this.api(path, request);
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new ErrorWithCode(`Not a qBittorrent answer from ${path}`, 'RESPONSE_IS_NOT_OK');
    }
  }

  // The rest of the API, for QbExtras: what has no Transmission counterpart

  call(path: string, request?: ApiRequest): Promise<string> {
    return this.api(path, request);
  }

  callJson<T>(path: string, request?: ApiRequest): Promise<T> {
    return this.json<T>(path, request);
  }

  async callBinary(path: string, request: ApiRequest): Promise<ArrayBuffer> {
    const { bytes } = await this.ask(path, { ...request, binary: true });
    if (!bytes) throw new ErrorWithCode(`No data from ${path}`, 'RESPONSE_IS_NOT_OK');
    return bytes;
  }

  /** The torrents of the last sync */
  knownTorrents(): QbTorrent[] {
    return [...this.torrents.values()];
  }

  private refreshedAt = 0;

  /** Brings what is known up to date, unless it has just been */
  async refresh(maxAge = 0): Promise<void> {
    if (this.synced && Date.now() - this.refreshedAt < maxAge) return;
    this.refreshedAt = Date.now();
    await this.sync();
  }

  /** The announce addresses of a host, each with the torrents that have it */
  trackersOf(host: string): [url: string, hashes: string[]][] {
    return [...this.trackers].filter(([url]) => announceHost(url) === host);
  }

  private async ensureWebApiVersion(): Promise<string> {
    if (!this.webApiVersion) {
      this.webApiVersion = (await this.api('app/webapiVersion')).trim();
    }
    return this.webApiVersion;
  }

  /** 5.0 (WebAPI 2.11) renamed pause/resume to stop/start */
  private async startStopNames(): Promise<{ start: string; stop: string }> {
    const version = await this.ensureWebApiVersion().catch(() => '2.11.0');
    return versionAtLeast(version, '2.11.0')
      ? { start: 'torrents/start', stop: 'torrents/stop' }
      : { start: 'torrents/resume', stop: 'torrents/pause' };
  }

  // ------------------------------------------------------- Torrent cache

  private remember(list: QbTorrent[], complete: boolean): void {
    if (complete) {
      this.torrents.clear();
      this.hashById.clear();
    }
    for (const torrent of list) {
      this.torrents.set(torrent.hash, torrent);
      this.hashById.set(hashToId(torrent.hash), torrent.hash);
    }
  }

  private async fetchList(hashes?: string[]): Promise<QbTorrent[]> {
    const query = hashes ? { hashes: hashes.join('|') } : undefined;
    const list = await this.json<QbTorrent[]>('torrents/info', { query });
    // Over what the sync had: this answer lacks what only the sync tells
    const merged = list.map((torrent) => ({ ...this.torrents.get(torrent.hash), ...torrent }));
    this.remember(merged, false);
    return merged;
  }

  /** Transmission ids (numbers or hashes) as qBittorrent hashes */
  async hashesOf(ids: unknown): Promise<string[]> {
    const list = Array.isArray(ids) ? ids : ids === undefined ? [] : [ids];
    const resolve = () =>
      list.map((id) =>
        typeof id === 'string' && /^[0-9a-f]{40}$/i.test(id)
          ? id.toLowerCase()
          : this.hashById.get(Number(id))
      );
    let hashes = resolve();
    if (hashes.some((hash) => !hash)) {
      await this.sync();
      hashes = resolve();
    }
    return hashes.filter((hash): hash is string => Boolean(hash));
  }

  private async requireHashes(ids: unknown): Promise<string> {
    const hashes = await this.hashesOf(ids);
    if (!hashes.length) throw refused('Torrent not found');
    return hashes.join('|');
  }

  /**
   * One step of qBittorrent's incremental sync (/sync/maindata): it answers
   * only what changed since the last step, field by field. The list, the
   * server state and the categories all come from it, so a poll of a long
   * list moves a few hundred bytes instead of the whole list each time.
   *
   * Whatever one step reports is kept until the list is read (`changed`,
   * `gone`): a step taken for the session or the free space must not swallow
   * the changes the next poll of the list has to show.
   */
  private async sync(): Promise<void> {
    if (!this.syncing) {
      this.syncing = this.syncStep().finally(() => {
        this.syncing = null;
      });
    }
    return this.syncing;
  }

  private async syncStep(): Promise<void> {
    const data = await this.json<{
      rid: number;
      full_update?: boolean;
      torrents?: Record<string, Partial<QbTorrent>>;
      torrents_removed?: string[];
      categories?: Record<string, { name?: string; savePath?: string }>;
      categories_removed?: string[];
      trackers?: Record<string, string[]>;
      trackers_removed?: string[];
      server_state?: Record<string, unknown>;
    }>('sync/maindata', { query: { rid: String(this.syncRid) } });

    if (data.full_update) {
      for (const hash of this.torrents.keys()) {
        if (!data.torrents?.[hash]) this.gone.add(hash);
      }
      this.torrents.clear();
      this.hashById.clear();
      this.serverState = {};
      this.categories = {};
      this.trackers.clear();
      this.synced = true;
    }
    for (const [hash, fields] of Object.entries(data.torrents ?? {})) {
      const previous = data.full_update ? undefined : this.torrents.get(hash);
      const torrent = { ...(previous ?? {}), ...fields, hash } as QbTorrent;
      this.torrents.set(hash, torrent);
      this.hashById.set(hashToId(hash), hash);
      this.changed.add(hash);
      this.gone.delete(hash);
    }
    for (const hash of data.torrents_removed ?? []) {
      this.torrents.delete(hash);
      this.hashById.delete(hashToId(hash));
      this.changed.delete(hash);
      this.gone.add(hash);
    }
    for (const [name, category] of Object.entries(data.categories ?? {})) {
      this.categories[name] = { ...(this.categories[name] ?? {}), ...category };
    }
    for (const name of data.categories_removed ?? []) delete this.categories[name];
    if (data.trackers || data.trackers_removed || data.torrents) this.placeTrackers(data);
    Object.assign(this.serverState, data.server_state ?? {});
    this.syncRid = data.rid;
  }

  /** Puts on each torrent the hosts it announces to, and marks those that changed */
  private placeTrackers(data: {
    trackers?: Record<string, string[]>;
    trackers_removed?: string[];
  }): void {
    for (const [url, hashes] of Object.entries(data.trackers ?? {})) this.trackers.set(url, hashes);
    for (const url of data.trackers_removed ?? []) this.trackers.delete(url);
    const hosts = new Map<string, Set<string>>();
    for (const [url, hashes] of this.trackers) {
      const host = announceHost(url);
      if (!host) continue;
      for (const hash of hashes) {
        const known = hosts.get(hash);
        if (known) known.add(host);
        else hosts.set(hash, new Set([host]));
      }
    }
    for (const torrent of this.torrents.values()) {
      const found = [...(hosts.get(torrent.hash) ?? [])].sort();
      // The one it is announcing to, when the server gave no list
      const current = !found.length && torrent.tracker ? announceHost(torrent.tracker) : null;
      const next = current ? [current] : found;
      if (next.join() === (torrent.tracker_hosts ?? []).join()) continue;
      torrent.tracker_hosts = next;
      this.changed.add(torrent.hash);
    }
  }

  /**
   * The list says that a tracker answered with an error, not which: "torrent
   * not registered" is read from the torrent's own trackers, a few at a time,
   * and asked again only now and then.
   */
  private async askTrackers(): Promise<void> {
    if (this.askingTrackers) return;
    this.askingTrackers = true;
    try {
      const now = Date.now();
      const due: QbTorrent[] = [];
      for (const torrent of this.torrents.values()) {
        if (!torrent.has_tracker_error) {
          this.setUnregistered(torrent, false);
          this.trackerWords.delete(torrent.hash);
          continue;
        }
        const known = this.trackerWords.get(torrent.hash);
        // A list read afresh has lost the answer
        if (known) this.setUnregistered(torrent, known.unregistered);
        if (!known || now - known.at > TRACKER_WORDS_TTL) due.push(torrent);
      }
      for (const hash of this.trackerWords.keys()) {
        if (!this.torrents.has(hash)) this.trackerWords.delete(hash);
      }
      await Promise.all(
        due.slice(0, TRACKERS_PER_POLL).map(async ({ hash }) => {
          const trackers = await this.json<QbTracker[]>('torrents/trackers', { query: { hash } });
          const unregistered = isUnregistered(trackers);
          this.trackerWords.set(hash, { at: now, unregistered });
          const torrent = this.torrents.get(hash);
          if (torrent) this.setUnregistered(torrent, unregistered);
        })
      );
    } catch {
      // Gone meanwhile, or the server is: the next poll asks again
    } finally {
      this.askingTrackers = false;
    }
  }

  private setUnregistered(torrent: QbTorrent, unregistered: boolean): void {
    if ((torrent.unregistered ?? false) === unregistered) return;
    torrent.unregistered = unregistered;
    this.changed.add(torrent.hash);
  }

  private async serverStateNow(): Promise<Record<string, unknown>> {
    await this.sync();
    return this.serverState;
  }

  // ------------------------------------------------------------ Dispatch

  sendAction(
    body: Record<string, unknown>,
    _customParser?: (text: string) => TransmissionResponse,
    _timeoutMs?: number
  ): Promise<TransmissionResponse> {
    const method = String(body.method);
    const args = (body.arguments ?? {}) as Args;
    return this.handle(method, args).then((result) => ({ result: 'success', arguments: result }));
  }

  private handle(method: string, args: Args): Promise<Args> {
    switch (method) {
      case 'torrent-get':
        return this.torrentGet(args);
      case 'torrent-start':
        return this.startStop('start', args);
      case 'torrent-stop':
        return this.startStop('stop', args);
      case 'torrent-start-now':
        return this.forceStart(args);
      case 'torrent-verify':
        return this.simple('torrents/recheck', args);
      case 'torrent-reannounce':
        return this.simple('torrents/reannounce', args);
      case 'torrent-remove':
        return this.remove(args);
      case 'torrent-set-location':
        return this.setLocation(args);
      case 'torrent-rename-path':
        return this.renamePath(args);
      case 'torrent-set':
        return this.torrentSet(args);
      case 'torrent-add':
        return this.torrentAdd(args);
      case 'queue-move-top':
        return this.queue('torrents/topPrio', args);
      case 'queue-move-up':
        return this.queue('torrents/increasePrio', args);
      case 'queue-move-down':
        return this.queue('torrents/decreasePrio', args);
      case 'queue-move-bottom':
        return this.queue('torrents/bottomPrio', args);
      case 'session-get':
        return this.sessionGet();
      case 'session-set':
        return this.sessionSet(args);
      case 'session-stats':
        return this.sessionStats();
      case 'free-space':
        return this.freeSpace(args);
      case 'port-test':
        return this.serverStateNow().then((state) => ({
          'port-is-open': state.connection_status === 'connected',
        }));
      case 'qbt-preview':
        return this.previewMagnet(args);
      case 'qbt-category':
        return this.changeCategory(args);
      case 'group-get':
        // qBittorrent has no bandwidth groups
        return Promise.resolve({ group: [] });
      case 'group-set':
        return Promise.resolve({});
      case 'blocklist-update':
        // qBittorrent reloads its IP filter on its own
        return Promise.resolve({ 'blocklist-size': 0 });
      default:
        return Promise.reject(refused(`${method} is not supported by qBittorrent`));
    }
  }

  // --------------------------------------------------------- torrent-get

  private async torrentGet(args: Args): Promise<Args> {
    const fields = new Set((args.fields as string[] | undefined) ?? []);
    const recently = args.ids === 'recently-active';
    const explicit = Array.isArray(args.ids) || typeof args.ids === 'number';

    if (explicit) {
      const hashes = await this.hashesOf(args.ids);
      const list = hashes.length ? await this.fetchList(hashes) : [];
      const torrents = list.map((torrent) => toTransmissionTorrent(torrent));
      await Promise.all(
        list.map((torrent, index) => this.addDetails(torrent, torrents[index], fields))
      );
      return { torrents };
    }

    const wasSynced = this.synced;
    await this.sync();
    // Not waited for: what they say shows with the next poll
    void this.askTrackers();

    if (recently && wasSynced) {
      // Only what moved since the last read, and what left
      const torrents = [...this.changed]
        .map((hash) => this.torrents.get(hash))
        .filter((torrent): torrent is QbTorrent => Boolean(torrent))
        .map((torrent) => toTransmissionTorrent(torrent));
      const removed = [...this.gone].map((hash) => hashToId(hash));
      this.changed.clear();
      this.gone.clear();
      return { torrents, removed };
    }

    const removed = [...this.gone].map((hash) => hashToId(hash));
    // Kept when it is not the list that asks: a seeding rule reads all torrents
    // too, and what it swallowed never reached the screen
    if (recently) {
      this.changed.clear();
      this.gone.clear();
    }
    const torrents = [...this.torrents.values()].map((torrent) => toTransmissionTorrent(torrent));
    return recently ? { torrents, removed } : { torrents };
  }

  /** What a torrent's own endpoints add to its list entry, when asked for */
  private async addDetails(torrent: QbTorrent, target: Args, fields: Set<string>): Promise<void> {
    const hash = torrent.hash;
    const jobs: Promise<void>[] = [];
    const wants = (set: Set<string>) => [...fields].some((field) => set.has(field));

    if (fields.has('files') || fields.has('fileStats')) {
      jobs.push(
        this.json<QbFile[]>('torrents/files', { query: { hash } }).then((files) => {
          Object.assign(target, toTransmissionFiles(files));
          target['file-count'] = files.length;
        })
      );
    }
    if (fields.has('peers')) {
      jobs.push(
        this.json<{ peers?: Record<string, QbPeer> }>('sync/torrentPeers', {
          query: { hash, rid: '0' },
        }).then((data) => {
          target.peers = toTransmissionPeers(data.peers ?? {});
        })
      );
    }
    // The poll asks for trackerStats too, but the list entry already holds the
    // swarm counts; only a request for one torrent's details reads them all
    if (wants(TRACKER_FIELDS) || (fields.has('trackerStats') && wants(PROPERTY_FIELDS))) {
      jobs.push(
        this.json<QbTracker[]>('torrents/trackers', { query: { hash } }).then((trackers) => {
          target.trackerStats = toTrackerStats(trackers);
          target.trackerList = toTrackerList(trackers);
          target.trackers = trackers
            .filter((tracker) => !/^\*\*/.test(tracker.url))
            .map((tracker, index) => ({ id: index, announce: tracker.url, tier: tracker.tier }));
        })
      );
    }
    if (wants(PROPERTY_FIELDS)) {
      jobs.push(
        this.json<Record<string, number | string | boolean>>('torrents/properties', {
          query: { hash },
        }).then((props) => {
          const n = (key: string) => (typeof props[key] === 'number' ? (props[key] as number) : 0);
          target.comment = (props.comment as string) ?? '';
          target.creator = (props.created_by as string) ?? '';
          target.dateCreated = n('creation_date') > 0 ? n('creation_date') : 0;
          target.pieceCount = n('pieces_num');
          target.pieceSize = n('piece_size');
          target.corruptEver = n('total_wasted');
          target.desiredAvailable = 0;
          target.secondsSeeding = n('seeding_time');
          target.secondsDownloading = Math.max(0, n('time_elapsed') - n('seeding_time'));
          target['peer-limit'] = 0;
        })
      );
      jobs.push(
        this.json<{ url: string }[]>('torrents/webseeds', { query: { hash } })
          .then((seeds) => {
            target.webseeds = seeds.map((seed) => seed.url);
          })
          .catch(() => {
            target.webseeds = [];
          })
      );
    }
    await Promise.all(jobs);
  }

  // ------------------------------------------------------------- Actions

  private async simple(path: string, args: Args): Promise<Args> {
    await this.api(path, { form: { hashes: await this.requireHashes(args.ids) } });
    return {};
  }

  private async startStop(which: 'start' | 'stop', args: Args): Promise<Args> {
    const hashes = await this.requireHashes(args.ids);
    const names = await this.startStopNames();
    if (which === 'stop') {
      // A forced torrent ignores the queue, not a stop; it stays forced
      // though, so it comes back forced when started again. Transmission's
      // stop has no such memory.
      await this.api('torrents/setForceStart', { form: { hashes, value: 'false' } }).catch(
        () => {}
      );
    }
    await this.api(names[which], { form: { hashes } });
    return {};
  }

  private async forceStart(args: Args): Promise<Args> {
    const hashes = await this.requireHashes(args.ids);
    await this.api('torrents/setForceStart', { form: { hashes, value: 'true' } });
    // A stopped torrent needs starting as well on 5.0 and later
    const names = await this.startStopNames();
    await this.api(names.start, { form: { hashes } }).catch(() => {});
    return {};
  }

  private async remove(args: Args): Promise<Args> {
    const hashes = await this.requireHashes(args.ids);
    const deleteFiles = Boolean(args['delete-local-data']);
    await this.api('torrents/delete', {
      form: { hashes, deleteFiles: deleteFiles ? 'true' : 'false' },
    });
    for (const hash of hashes.split('|')) {
      this.torrents.delete(hash);
      this.hashById.delete(hashToId(hash));
    }
    return {};
  }

  private async setLocation(args: Args): Promise<Args> {
    const hashes = await this.requireHashes(args.ids);
    await this.api('torrents/setLocation', {
      form: { hashes, location: String(args.location ?? '') },
    });
    return {};
  }

  private async queue(path: string, args: Args): Promise<Args> {
    try {
      return await this.simple(path, args);
    } catch (err) {
      if ((err as ErrorWithCode).code === 'TRANSMISSION_ERROR') {
        throw refused('The queue is off in qBittorrent: turn on torrent queueing to order it');
      }
      throw err;
    }
  }

  /**
   * Transmission renames a file or a folder inside a torrent, the top one
   * included, by its path. qBittorrent has one call for files, one for
   * folders, and the torrent's display name apart from both.
   */
  private async renamePath(args: Args): Promise<Args> {
    const [hash] = await this.hashesOf(args.ids);
    if (!hash) throw refused('Torrent not found');
    const path = String(args.path ?? '');
    const name = String(args.name ?? '');
    const files = await this.json<QbFile[]>('torrents/files', { query: { hash } });
    const parent = path.includes('/') ? path.slice(0, path.lastIndexOf('/') + 1) : '';
    const newPath = parent + name;
    const isFile = files.some((file) => file.name === path);
    const isFolder = files.some((file) => file.name.startsWith(`${path}/`));

    if (isFile) {
      await this.api('torrents/renameFile', { form: { hash, oldPath: path, newPath } });
    } else if (isFolder) {
      await this.api('torrents/renameFolder', { form: { hash, oldPath: path, newPath } });
    }
    // The top of the torrent is also what qBittorrent shows as its name
    if (!path.includes('/')) {
      await this.api('torrents/rename', { form: { hash, name } });
    }
    return { path, name, id: hashToId(hash) };
  }

  private async torrentSet(args: Args): Promise<Args> {
    const hashList = await this.hashesOf(args.ids);
    if (!hashList.length) throw refused('Torrent not found');
    const hashes = hashList.join('|');
    const jobs: Promise<unknown>[] = [];

    if (Array.isArray(args.labels)) {
      const wanted = (args.labels as string[]).map((label) => label.trim()).filter(Boolean);
      for (const hash of hashList) {
        const current = splitTags(this.torrents.get(hash)?.tags ?? '');
        const drop = current.filter((tag) => !wanted.includes(tag));
        if (drop.length) {
          jobs.push(
            this.api('torrents/removeTags', { form: { hashes: hash, tags: drop.join(',') } })
          );
        }
      }
      if (wanted.length) {
        jobs.push(this.api('torrents/addTags', { form: { hashes, tags: wanted.join(',') } }));
      }
    }

    if ('downloadLimited' in args || 'downloadLimit' in args) {
      const on = 'downloadLimited' in args ? Boolean(args.downloadLimited) : true;
      const limit = on ? Math.max(0, Number(args.downloadLimit ?? 0)) * SPEED_UNIT : 0;
      jobs.push(this.api('torrents/setDownloadLimit', { form: { hashes, limit: String(limit) } }));
    }
    if ('uploadLimited' in args || 'uploadLimit' in args) {
      const on = 'uploadLimited' in args ? Boolean(args.uploadLimited) : true;
      const limit = on ? Math.max(0, Number(args.uploadLimit ?? 0)) * SPEED_UNIT : 0;
      jobs.push(this.api('torrents/setUploadLimit', { form: { hashes, limit: String(limit) } }));
    }

    // qBittorrent sets its three share limits together: the ones not asked
    // for are sent as they are, and kept here, so a second change made before
    // the next poll does not put the first one back
    const timeLimit = args['qbt-seedingTimeLimit'];
    if ('seedRatioMode' in args || 'seedIdleMode' in args || typeof timeLimit === 'number') {
      const fromMode = (mode: unknown, value: unknown) =>
        Number(mode) === 0 ? -2 : Number(mode) === 2 ? -1 : Math.max(0, Number(value ?? 0));
      for (const hash of hashList) {
        const torrent = this.torrents.get(hash);
        const ratio =
          'seedRatioMode' in args
            ? fromMode(args.seedRatioMode, args.seedRatioLimit)
            : (torrent?.ratio_limit ?? -2);
        const idle =
          'seedIdleMode' in args
            ? fromMode(args.seedIdleMode, args.seedIdleLimit)
            : (torrent?.inactive_seeding_time_limit ?? -2);
        const time =
          typeof timeLimit === 'number'
            ? Math.max(-2, Math.trunc(timeLimit))
            : (torrent?.seeding_time_limit ?? -2);
        const before = torrent && {
          ratio_limit: torrent.ratio_limit,
          inactive_seeding_time_limit: torrent.inactive_seeding_time_limit,
          seeding_time_limit: torrent.seeding_time_limit,
        };
        if (torrent) {
          torrent.ratio_limit = ratio;
          torrent.inactive_seeding_time_limit = idle;
          torrent.seeding_time_limit = time;
        }
        jobs.push(
          this.api('torrents/setShareLimits', {
            form: {
              hashes: hash,
              ratioLimit: String(ratio),
              seedingTimeLimit: String(time),
              inactiveSeedingTimeLimit: String(idle),
              // Required from WebAPI 2.12 and 2.15.3 on, and sent as they are:
              // left out, the call is refused. Older servers ignore them
              shareLimitAction: torrent?.share_limit_action ?? 'Default',
              shareLimitsMode: torrent?.share_limits_mode ?? 'Default',
            },
          }).catch((err) => {
            // Refused: the values kept above were never the server's
            if (torrent) Object.assign(torrent, before);
            throw err;
          })
        );
      }
    }

    // The add-on's "group" slot carries the category: qBittorrent has no
    // bandwidth groups, and a category is what a torrent belongs to there
    const category = typeof args.group === 'string' ? args.group : args['qbt-category'];
    if (typeof category === 'string') {
      jobs.push(this.api('torrents/setCategory', { form: { hashes, category } }));
    }

    const flip = (wanted: unknown, field: keyof QbTorrent, path: string) => {
      if (typeof wanted !== 'boolean') return;
      const toggle = hashList.filter(
        (hash) => Boolean(this.torrents.get(hash)?.[field]) !== wanted
      );
      if (toggle.length) jobs.push(this.api(path, { form: { hashes: toggle.join('|') } }));
    };
    flip(args['qbt-firstLastPiecePrio'], 'f_l_piece_prio', 'torrents/toggleFirstLastPiecePrio');
    if (typeof args['qbt-superSeeding'] === 'boolean') {
      jobs.push(
        this.api('torrents/setSuperSeeding', {
          form: { hashes, value: String(args['qbt-superSeeding']) },
        })
      );
    }
    if (typeof args['qbt-autoTMM'] === 'boolean') {
      jobs.push(
        this.api('torrents/setAutoManagement', {
          form: { hashes, enable: String(args['qbt-autoTMM']) },
        })
      );
    }
    if (typeof args['qbt-forceStart'] === 'boolean') {
      jobs.push(
        this.api('torrents/setForceStart', {
          form: { hashes, value: String(args['qbt-forceStart']) },
        })
      );
    }
    const sequential = args.sequential_download ?? args.sequentialDownload;
    if (typeof sequential === 'boolean') {
      const toggle = hashList.filter((hash) => this.torrents.get(hash)?.seq_dl !== sequential);
      if (toggle.length) {
        jobs.push(
          this.api('torrents/toggleSequentialDownload', { form: { hashes: toggle.join('|') } })
        );
      }
    }

    if (typeof args.trackerList === 'string') {
      const wanted = parseTrackerList(args.trackerList);
      for (const hash of hashList) {
        jobs.push(
          this.json<QbTracker[]>('torrents/trackers', { query: { hash } }).then(
            async (trackers) => {
              const current = trackers
                .map((tracker) => tracker.url)
                .filter((url) => !/^\*\*/.test(url));
              const drop = current.filter((url) => !wanted.includes(url));
              const add = wanted.filter((url) => !current.includes(url));
              if (drop.length) {
                await this.api('torrents/removeTrackers', { form: { hash, urls: drop.join('|') } });
              }
              if (add.length) {
                await this.api('torrents/addTrackers', { form: { hash, urls: add.join('\n') } });
              }
            }
          )
        );
      }
    }

    const filePriorities: [string, number][] = [
      ['files-wanted', 1],
      ['files-unwanted', 0],
      ['priority-high', 6],
      ['priority-normal', 1],
      ['priority-low', 1],
    ];
    for (const [key, priority] of filePriorities) {
      const indexes = args[key];
      if (!Array.isArray(indexes) || !indexes.length) continue;
      for (const hash of hashList) {
        jobs.push(
          this.setFilePriority(hash, indexes as number[], priority, key.startsWith('priority'))
        );
      }
    }

    await Promise.all(jobs);
    return {};
  }

  /**
   * qBittorrent has one value for a file: 0 is "not downloaded". A priority
   * given to a file that is not downloaded would include it again, which
   * Transmission's priority never does, so those files are left alone.
   */
  private async setFilePriority(
    hash: string,
    indexes: number[],
    priority: number,
    keepExcluded: boolean
  ): Promise<void> {
    let ids = indexes;
    if (keepExcluded) {
      const files = await this.json<QbFile[]>('torrents/files', { query: { hash } });
      ids = indexes.filter((index) => (files[index]?.priority ?? 1) > 0);
    }
    if (!ids.length) return;
    await this.api('torrents/filePrio', {
      form: { hash, id: ids.join('|'), priority: String(priority) },
    });
  }

  private async torrentAdd(args: Args): Promise<Args> {
    const form = new FormData();
    let hash: string | null;
    let name: string | null;
    let files: TorrentFile[] | null = null;

    if (typeof args.metainfo === 'string') {
      const bytes = base64ToBytes(args.metainfo);
      files = listTorrentFiles(bytes)?.files ?? null;
      hash = await torrentInfoHash(bytes);
      name = findName(bytes);
      form.append(
        'torrents',
        new Blob([bytes as BlobPart], { type: 'application/x-bittorrent' }),
        `${name ?? 'file'}.torrent`
      );
    } else if (typeof args.filename === 'string') {
      ({ hash, name } = magnetInfo(args.filename));
      form.append('urls', args.filename);
      const plugin = args['qbt-downloader'];
      if (typeof plugin === 'string' && plugin && !/^magnet:/i.test(args.filename)) {
        // The search plugin that found it knows how to get it. Until 5.1 that
        // was a call of its own, which takes no options
        if (!versionAtLeast(await this.ensureWebApiVersion(), '2.13.1')) {
          await this.api('search/downloadTorrent', {
            form: { torrentUrl: args.filename, pluginName: plugin },
          });
          return { 'torrent-added': { id: 0, name: args.filename } };
        }
        form.append('downloader', plugin);
      }
    } else {
      throw refused('Nothing to add');
    }

    if (hash) {
      const existing = await this.fetchList([hash]).catch(() => []);
      if (existing.length) {
        const torrent = existing[0];
        return {
          'torrent-duplicate': {
            id: hashToId(torrent.hash),
            name: torrent.name,
            hashString: torrent.hash,
          },
        };
      }
    }

    if (typeof args['download-dir'] === 'string' && args['download-dir']) {
      form.append('savepath', args['download-dir']);
    }
    if (typeof args.paused === 'boolean') {
      // "paused" before 5.0, "stopped" from then on
      form.append('paused', String(args.paused));
      form.append('stopped', String(args.paused));
    }
    if (Array.isArray(args.labels) && args.labels.length) {
      form.append('tags', (args.labels as string[]).join(','));
    }
    if (args.sequential_download === true) form.append('sequentialDownload', 'true');
    if (typeof args['qbt-category'] === 'string' && args['qbt-category']) {
      form.append('category', args['qbt-category']);
    }
    if (typeof args['qbt-contentLayout'] === 'string') {
      form.append('contentLayout', args['qbt-contentLayout']);
    }
    if (args['qbt-skipChecking'] === true) {
      // "skip_checking" until WebAPI 2.16, "seedMode" from then on
      form.append('skip_checking', 'true');
      form.append('seedMode', 'true');
    }
    if (args['qbt-firstLastPiecePrio'] === true) form.append('firstLastPiecePrio', 'true');
    if (typeof args['qbt-addToTopOfQueue'] === 'boolean') {
      form.append('addToTopOfQueue', String(args['qbt-addToTopOfQueue']));
    }
    for (const [key, param] of [
      ['downloadLimit', 'dlLimit'],
      ['uploadLimit', 'upLimit'],
    ] as const) {
      const limit = Number(args[key] ?? 0);
      if (limit > 0) form.append(param, String(limit * SPEED_UNIT));
    }

    // Files left out in the preview. A magnet's are known to the server, which
    // takes their priorities with it. A .torrent is added stopped, its files
    // set, then started: that works on every version, and nothing unwanted is
    // fetched in between
    const unwanted = Array.isArray(args['files-unwanted'])
      ? (args['files-unwanted'] as number[])
      : [];
    const chooseAfter = unwanted.length > 0 && files !== null;
    let startAfter = false;
    if (unwanted.length && !chooseAfter) {
      const count = Number(args['qbt-fileCount']);
      if (!(count > 0)) throw refused('The files of this torrent are not known yet');
      form.append(
        'filePriorities',
        Array.from({ length: count }, (_, i) => (unwanted.includes(i) ? 0 : 1)).join(',')
      );
    }
    if (chooseAfter) {
      startAfter =
        typeof args.paused === 'boolean' ? !args.paused : await this.startsAddedTorrents();
      form.set('paused', 'true');
      form.set('stopped', 'true');
    }

    const text = await this.api('torrents/add', { body: form });
    if (/^fails/i.test(text.trim())) {
      throw refused(
        'qBittorrent refused the torrent: it may already be in the list, or be invalid'
      );
    }

    if (!hash) {
      // A .torrent link qBittorrent downloads itself: its hash is not known here
      return { 'torrent-added': { id: 0, name: name ?? String(args.filename ?? 'torrent') } };
    }
    if (chooseAfter && files) await this.leaveOutFiles(hash, files, unwanted, startAfter);
    const added = await this.fetchList([hash]).catch(() => []);
    const torrent = added[0];
    return {
      'torrent-added': {
        id: hashToId(hash),
        name: torrent?.name ?? name ?? hash,
        hashString: hash,
      },
    };
  }

  private async startsAddedTorrents(): Promise<boolean> {
    const prefs = await this.json<Record<string, unknown>>('app/preferences');
    return !(prefs.add_stopped_enabled ?? prefs.start_paused_enabled ?? false);
  }

  /** Leaves files out of a torrent just added stopped, then starts it if wanted */
  private async leaveOutFiles(
    hash: string,
    expected: TorrentFile[],
    unwanted: number[],
    start: boolean
  ): Promise<void> {
    // The torrent takes a moment to be in the list
    let files: QbFile[] = [];
    for (let attempt = 0; attempt < 20 && !files.length; attempt++) {
      if (attempt) await new Promise((resolve) => setTimeout(resolve, 250));
      files = await this.json<QbFile[]>('torrents/files', { query: { hash } }).catch(() => []);
    }
    const sameFiles =
      files.length === expected.length &&
      files.every((file, i) => (file.index ?? i) === i && file.size === expected[i].size);
    if (!sameFiles) {
      throw refused(
        'Added, but left stopped: its files could not be matched with the ones chosen. Choose them in its file list, then start it'
      );
    }
    await this.api('torrents/filePrio', {
      form: { hash, id: unwanted.join('|'), priority: '0' },
    });
    if (start) {
      const names = await this.startStopNames();
      await this.api(names.start, { form: { hashes: hash } });
    }
  }

  /**
   * The files of a magnet, before it is added. The server fetches them from
   * the swarm, so the first answers may be "not yet": ask again.
   */
  private async previewMagnet(args: Args): Promise<Args> {
    const version = await this.ensureWebApiVersion();
    if (!versionAtLeast(version, '2.11.9')) {
      throw refused('The files of a magnet can be shown from qBittorrent 5.2 on');
    }
    const data = await this.json<{
      info?: { name?: string; files?: { path: string; length: number; priority?: number }[] };
    }>('torrents/fetchMetadata', { form: { source: String(args.filename) } });
    if (!data.info?.files?.length) return { pending: true };
    return {
      name: data.info.name ?? '',
      files: data.info.files.map((file) => ({
        name: file.path,
        size: file.length,
        // Left out already by the server's "excluded file names"
        ...(file.priority === 0 ? { excluded: true } : {}),
      })),
    };
  }

  private async changeCategory(args: Args): Promise<Args> {
    const category = String(args.name ?? '');
    if (!category) throw refused('A category needs a name');
    if (args.change === 'remove') {
      await this.api('torrents/removeCategories', { form: { categories: category } });
    } else {
      const path = args.change === 'create' ? 'createCategory' : 'editCategory';
      await this.api(`torrents/${path}`, {
        form: { category, savePath: String(args.savePath ?? '').trim() },
      });
    }
    return {};
  }

  // ------------------------------------------------------------- Session

  private async sessionGet(): Promise<Args> {
    const [version, prefs, mode, state, categories] = await Promise.all([
      this.api('app/version').then((text) => text.trim()),
      this.json<Record<string, unknown>>('app/preferences'),
      this.api('transfer/speedLimitsMode').then((text) => text.trim()),
      this.serverStateNow().catch(() => this.serverState),
      // Categories are where qBittorrent keeps its download folders; a server
      // without any still answers the rest
      this.json<Record<string, { name?: string; savePath?: string }>>('torrents/categories').catch(
        () => ({})
      ),
    ]);
    await this.ensureWebApiVersion().catch(() => {});
    const freeSpace =
      typeof state.free_space_on_disk === 'number'
        ? (state.free_space_on_disk as number)
        : undefined;
    const settings = toSessionSettings(prefs, {
      version: `qBittorrent ${version}`,
      altSpeedEnabled: mode === '1',
      freeSpace,
      categories,
    });
    // Remember the limits as Transmission sees them: a limit switched off
    // keeps its last value on this side, as it does in Transmission
    for (const [key, side] of [
      ['speed-limit-down', 'down'],
      ['speed-limit-up', 'up'],
    ] as const) {
      const value = settings[key] as number;
      if (value > 0) this.limits[side] = { value, enabled: true };
      else this.limits[side] = { value: this.limits[side].value, enabled: false };
      settings[key] = this.limits[side].value;
      settings[`${key}-enabled`] = this.limits[side].enabled;
    }
    // The share limits as well: switched off, qBittorrent gives -1 for them
    for (const limit of SHARE_LIMITS) {
      const value = Number(prefs[limit.pref]);
      const kept = this.shareLimits.get(limit.key) ?? limit.fallback;
      const enabled = prefs[`${limit.pref}_enabled`] === true && value >= 0;
      this.shareLimits.set(limit.key, value >= 0 ? value : kept);
      this.shareLimitsOn.set(limit.key, enabled);
      settings[limit.key] = value >= 0 ? value : kept;
      settings[limit.switchKey] = enabled;
    }
    const port = Number(settings['peer-port']);
    if (port > 0) this.peerPort = port;
    else settings['peer-port'] = this.peerPort;
    this.rpcVersion = settings['rpc-version'] as number;
    return settings;
  }

  private async sessionSet(args: Args): Promise<Args> {
    const { prefs, altSpeedEnabled } = toPreferences(args);
    // Switched off, qBittorrent takes no notice until it is given a port
    if (prefs.random_port === false && prefs.listen_port === undefined) {
      prefs.listen_port = this.peerPort;
    }

    for (const [key, side, pref] of [
      ['speed-limit-down', 'down', 'dl_limit'],
      ['speed-limit-up', 'up', 'up_limit'],
    ] as const) {
      const hasValue = key in args;
      const hasSwitch = `${key}-enabled` in args;
      if (!hasValue && !hasSwitch) continue;
      const limit = this.limits[side];
      if (hasValue) limit.value = Math.max(0, Number(args[key]));
      if (hasSwitch) limit.enabled = Boolean(args[`${key}-enabled`]);
      prefs[pref] = limit.enabled ? limit.value * SPEED_UNIT : 0;
    }

    // A share limit is switched on together with its value, and off alone: with
    // the switch only, qBittorrent 5.2 changes nothing and 4.x takes the limit
    // as 0, which stops every seeding torrent at once
    for (const limit of SHARE_LIMITS) {
      const hasValue = limit.key in args;
      const hasSwitch = limit.switchKey in args;
      if (!hasValue && !hasSwitch) continue;
      const value = hasValue
        ? Math.max(0, Number(args[limit.key]))
        : (this.shareLimits.get(limit.key) ?? limit.fallback);
      const on = hasSwitch
        ? Boolean(args[limit.switchKey])
        : (this.shareLimitsOn.get(limit.key) ?? false);
      this.shareLimits.set(limit.key, value);
      this.shareLimitsOn.set(limit.key, on);
      if (on) {
        prefs[`${limit.pref}_enabled`] = true;
        prefs[limit.pref] = value;
      } else if (hasSwitch) {
        prefs[`${limit.pref}_enabled`] = false;
      }
    }

    const jobs: Promise<unknown>[] = [];
    if (Object.keys(prefs).length) {
      jobs.push(this.api('app/setPreferences', { form: { json: JSON.stringify(prefs) } }));
    }
    if (altSpeedEnabled !== undefined) {
      jobs.push(
        this.api('transfer/speedLimitsMode').then(async (text) => {
          if ((text.trim() === '1') !== altSpeedEnabled) {
            await this.api('transfer/toggleSpeedLimitsMode', { method: 'POST' });
          }
        })
      );
    }
    await Promise.all(jobs);
    return {};
  }

  private async sessionStats(): Promise<Args> {
    const [info, state] = await Promise.all([
      this.json<Record<string, number>>('transfer/info'),
      this.serverStateNow().catch(() => this.serverState),
    ]);
    const all = (key: string) => (typeof state[key] === 'number' ? (state[key] as number) : 0);
    return {
      downloadSpeed: info.dl_info_speed ?? 0,
      uploadSpeed: info.up_info_speed ?? 0,
      activeTorrentCount: 0,
      pausedTorrentCount: 0,
      torrentCount: this.torrents.size,
      'current-stats': {
        downloadedBytes: info.dl_info_data ?? 0,
        uploadedBytes: info.up_info_data ?? 0,
        filesAdded: 0,
        sessionCount: 1,
        secondsActive: 0,
      },
      'cumulative-stats': {
        downloadedBytes: all('alltime_dl'),
        uploadedBytes: all('alltime_ul'),
        filesAdded: 0,
        sessionCount: 0,
        secondsActive: 0,
      },
    };
  }

  private async freeSpace(args: Args): Promise<Args> {
    // qBittorrent reports the free space of its default save path only
    const state = await this.serverStateNow();
    const free = typeof state.free_space_on_disk === 'number' ? state.free_space_on_disk : -1;
    // -1 is qBittorrent not knowing: shown as "-1 B", or read as a full disk
    if (free < 0) throw refused('qBittorrent does not report the free space of its disk');
    return { path: String(args.path ?? ''), 'size-bytes': free };
  }
}

export default QbittorrentTransport;
