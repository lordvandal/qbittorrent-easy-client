import ErrorWithCode from '../../tools/ErrorWithCode';
import fetchWithTimeout from '../../tools/fetchWithTimeout';
import { FETCH_TIMEOUT } from '../../constants';
import type { TransmissionResponse } from '../TransmissionTransport';
import type { RpcTransport } from '../rpcTransport';
import {
  hashToId,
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
import { findName, magnetInfo, torrentInfoHash } from './infoHash';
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
}

interface ApiAnswer {
  status: number;
  text: string;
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
  private lastIds = new Set<number>();

  private loginPromise: Promise<void> | null = null;
  private webApiVersion: string | null = null;

  /** /sync/maindata is incremental: its rid and the server state built from it */
  private syncRid = 0;
  private serverState: Record<string, unknown> = {};

  /**
   * qBittorrent has no switch for a speed limit, only a value where 0 means
   * none. Transmission keeps both, so the value of a switched-off limit is
   * remembered here, in kB/s.
   */
  private limits = {
    down: { value: 0, enabled: false },
    up: { value: 0, enabled: false },
  };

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
      async (response) => ({ status: response.status, text: await response.text() })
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
      return answer.text;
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
        `Unauthorized: qBittorrent refused the request, check Host header validation and CSRF protection (${where})`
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
    this.remember(list, !hashes);
    return list;
  }

  /** Transmission ids (numbers or hashes) as qBittorrent hashes */
  private async hashesOf(ids: unknown): Promise<string[]> {
    const list = Array.isArray(ids) ? ids : ids === undefined ? [] : [ids];
    const resolve = () =>
      list.map((id) =>
        typeof id === 'string' && /^[0-9a-f]{40}$/i.test(id)
          ? id.toLowerCase()
          : this.hashById.get(Number(id))
      );
    let hashes = resolve();
    if (hashes.some((hash) => !hash)) {
      await this.fetchList();
      hashes = resolve();
    }
    return hashes.filter((hash): hash is string => Boolean(hash));
  }

  private async requireHashes(ids: unknown): Promise<string> {
    const hashes = await this.hashesOf(ids);
    if (!hashes.length) throw refused('Torrent not found');
    return hashes.join('|');
  }

  private async serverStateNow(): Promise<Record<string, unknown>> {
    const data = await this.json<{
      rid: number;
      full_update?: boolean;
      server_state?: Record<string, unknown>;
    }>('sync/maindata', { query: { rid: String(this.syncRid) } });
    if (data.full_update) this.serverState = {};
    Object.assign(this.serverState, data.server_state ?? {});
    this.syncRid = data.rid;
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

    let list: QbTorrent[];
    if (explicit) {
      const hashes = await this.hashesOf(args.ids);
      list = hashes.length ? await this.fetchList(hashes) : [];
    } else {
      list = await this.fetchList();
    }

    const torrents = list.map((torrent) => toTransmissionTorrent(torrent));

    if (explicit) {
      await Promise.all(
        list.map((torrent, index) => this.addDetails(torrent, torrents[index], fields))
      );
      return { torrents };
    }

    if (recently) {
      // qBittorrent has no "recently active" list: the full one is sent, with
      // the torrents that left since the last one
      const ids = new Set(torrents.map((torrent) => torrent.id as number));
      const removed = [...this.lastIds].filter((id) => !ids.has(id));
      this.lastIds = ids;
      return { torrents, removed };
    }
    this.lastIds = new Set(torrents.map((torrent) => torrent.id as number));
    return { torrents };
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

    if ('seedRatioMode' in args || 'seedIdleMode' in args) {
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
        jobs.push(
          this.api('torrents/setShareLimits', {
            form: {
              hashes: hash,
              ratioLimit: String(ratio),
              seedingTimeLimit: String(torrent?.seeding_time_limit ?? -2),
              inactiveSeedingTimeLimit: String(idle),
            },
          })
        );
      }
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

    if (typeof args.metainfo === 'string') {
      const bytes = base64ToBytes(args.metainfo);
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
    if (typeof args.cookies === 'string' && args.cookies) form.append('cookie', args.cookies);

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
    this.rpcVersion = settings['rpc-version'] as number;
    return settings;
  }

  private async sessionSet(args: Args): Promise<Args> {
    const { prefs, altSpeedEnabled } = toPreferences(args);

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
