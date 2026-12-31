import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import QbittorrentTransport from '../QbittorrentTransport';
import { hashToId, TR_STATUS, toPreferences, toSessionSettings } from '../mapping';
import { magnetInfo, torrentInfoHash, findName, listTorrentFiles } from '../../../tools/infoHash';

/**
 * A small qBittorrent: enough of the WebUI API to answer what the transport
 * asks, with every request recorded so the calls themselves can be checked.
 */

const HASH_A = 'a'.repeat(40);
const HASH_B = 'b'.repeat(40);

function torrent(hash: string, extra: Record<string, unknown> = {}) {
  return {
    hash,
    name: `torrent-${hash[0]}`,
    state: 'uploading',
    size: 1000,
    total_size: 2000,
    progress: 1,
    downloaded: 1000,
    uploaded: 3000,
    dlspeed: 0,
    upspeed: 4800,
    eta: 8640000,
    num_seeds: 0,
    num_leechs: 2,
    num_complete: 10,
    num_incomplete: 5,
    priority: 0,
    added_on: 1700000000,
    completion_on: 1700000500,
    last_activity: 1700001000,
    save_path: '/downloads/',
    ratio: 3,
    ratio_limit: -2,
    seeding_time: 600,
    seeding_time_limit: -2,
    inactive_seeding_time_limit: -2,
    tags: 'movies, linux',
    category: '',
    tracker: 'https://tracker.example/announce',
    seq_dl: false,
    force_start: false,
    private: true,
    dl_limit: 0,
    up_limit: 0,
    ...extra,
  };
}

interface Call {
  path: string;
  method: string;
  query: Record<string, string>;
  form: Record<string, string>;
  headers: Record<string, string>;
  credentials?: RequestCredentials;
  body?: BodyInit | null;
}

let calls: Call[];
let torrents: ReturnType<typeof torrent>[];
let prefs: Record<string, unknown>;
let speedMode: string;
let announces: Record<string, string[]>;
let trackerMessage: string;
let loggedIn: boolean;
let webApiVersion: string;
let config: { authenticationRequired: boolean; login: string; password: string };
let refuseAdd: boolean;
/** Whether the server asks to sign in (the add-on's own setting is apart) */
let serverWantsAuth: boolean;
let sentAt: Map<number, Map<string, Record<string, unknown>>>;
let ridCounter: number;
let metadata: unknown;
let categories: Record<string, { name: string; savePath: string }>;

function reply(status: number, body: unknown = ''): Response {
  if (status === 204) return new Response(null, { status });
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
}

function server(call: Call): Response {
  const { path, form, query } = call;
  if (path === 'auth/login') {
    if (form.username === 'me' && form.password === 'pass') {
      loggedIn = true;
      return reply(204);
    }
    return reply(200, 'Fails.');
  }
  const keyOk = call.headers.Authorization === 'Bearer qbt_key';
  if (serverWantsAuth && !keyOk && !loggedIn) return reply(403, 'Forbidden');

  const pick = (list: string) =>
    list === 'all' ? torrents : torrents.filter((t) => list.split('|').includes(t.hash));

  switch (path) {
    case 'app/version':
      return reply(200, 'v5.1.2');
    case 'app/webapiVersion':
      return reply(200, webApiVersion);
    case 'app/preferences':
      return reply(200, prefs);
    case 'app/setPreferences':
      Object.assign(prefs, JSON.parse(form.json));
      return reply(200);
    case 'transfer/speedLimitsMode':
      return reply(200, speedMode);
    case 'transfer/toggleSpeedLimitsMode':
      speedMode = speedMode === '1' ? '0' : '1';
      return reply(200);
    case 'transfer/info':
      return reply(200, { dl_info_speed: 1, up_info_speed: 2, dl_info_data: 30, up_info_data: 40 });
    case 'sync/maindata': {
      // Like qBittorrent: everything on rid 0, then only what changed,
      // field by field, and the hashes that left
      const full = query.rid === '0' || !sentAt.has(Number(query.rid));
      const before = full
        ? new Map<string, Record<string, unknown>>()
        : sentAt.get(Number(query.rid))!;
      const now = new Map(torrents.map((t) => [t.hash, { ...t } as Record<string, unknown>]));
      const delta: Record<string, Record<string, unknown>> = {};
      for (const [hash, fields] of now) {
        const old = before.get(hash);
        const changed: Record<string, unknown> = {};
        for (const [key, value] of Object.entries(fields)) {
          if (key === 'hash') continue;
          if (!old || JSON.stringify(old[key]) !== JSON.stringify(value)) changed[key] = value;
        }
        if (!old || Object.keys(changed).length) delta[hash] = changed;
      }
      const removed = [...before.keys()].filter((hash) => !now.has(hash));
      const rid = ++ridCounter;
      sentAt.set(rid, now);
      return reply(200, {
        rid,
        full_update: full,
        torrents: delta,
        ...(removed.length ? { torrents_removed: removed } : {}),
        categories: full ? categories : {},
        ...(full ? { trackers: announces } : {}),
        server_state: { free_space_on_disk: 1073741824, alltime_dl: 5, alltime_ul: 6 },
      });
    }
    case 'torrents/info':
      return reply(200, query.hashes ? pick(query.hashes) : torrents);
    case 'torrents/files':
      return reply(200, [
        { index: 0, name: 'dir/a.mkv', size: 100, progress: 0.5, priority: 1 },
        { index: 1, name: 'dir/b.nfo', size: 10, progress: 0, priority: 0 },
      ]);
    case 'torrents/trackers':
      if (trackerMessage) {
        return reply(200, [
          { url: 'https://t1/announce', tier: 0, status: 5, msg: trackerMessage },
        ]);
      }
      return reply(200, [
        {
          url: '** [DHT] **',
          tier: -1,
          status: 2,
          num_seeds: 0,
          num_leeches: 0,
          num_downloaded: 0,
          msg: '',
        },
        {
          url: 'https://t1/announce',
          tier: 0,
          status: 2,
          num_seeds: 9,
          num_leeches: 3,
          num_downloaded: 50,
          msg: '',
        },
        {
          url: 'https://t2/announce',
          tier: 1,
          status: 4,
          num_seeds: 0,
          num_leeches: 0,
          num_downloaded: 0,
          msg: 'timed out',
        },
      ]);
    case 'torrents/properties':
      return reply(200, {
        comment: 'hello',
        created_by: 'mktorrent',
        creation_date: 1600000000,
        pieces_num: 40,
        piece_size: 262144,
        total_wasted: 0,
        time_elapsed: 1000,
        seeding_time: 600,
      });
    case 'torrents/webseeds':
      return reply(200, []);
    case 'sync/torrentPeers':
      return reply(200, {
        peers: {
          '1.2.3.4:5000': {
            ip: '1.2.3.4',
            port: 5000,
            client: 'qBittorrent 5.1',
            progress: 0.5,
            dl_speed: 10,
            up_speed: 20,
            flags: 'D E P',
            connection: 'μTP',
          },
        },
      });
    case 'torrents/delete':
      torrents = torrents.filter((t) => !form.hashes.split('|').includes(t.hash));
      return reply(200);
    case 'torrents/add': {
      if (refuseAdd) return reply(200, 'Fails.');
      const urls = (call.body as FormData).get('urls');
      const hash = magnetInfo(String(urls ?? '')).hash ?? HASH_B;
      torrents.push(torrent(hash, { name: 'new one', state: 'metaDL' }));
      return reply(200, 'Ok.');
    }
    case 'torrents/start':
    case 'torrents/stop':
    case 'torrents/resume':
    case 'torrents/pause':
    case 'torrents/setForceStart':
    case 'torrents/recheck':
    case 'torrents/addTags':
    case 'torrents/removeTags':
    case 'torrents/filePrio':
    case 'torrents/setDownloadLimit':
    case 'torrents/setUploadLimit':
    case 'torrents/toggleSequentialDownload':
    case 'torrents/setCategory':
    case 'torrents/toggleFirstLastPiecePrio':
    case 'torrents/setSuperSeeding':
    case 'torrents/setAutoManagement':
    case 'torrents/addTrackers':
    case 'torrents/removeTrackers':
      return webApiVersion < '2.11' && (path === 'torrents/start' || path === 'torrents/stop')
        ? reply(404)
        : reply(200);
    case 'torrents/setShareLimits':
      // 5.3 refuses the call without the last two
      return form.shareLimitAction && form.shareLimitsMode
        ? reply(200)
        : reply(400, 'Missing required parameters');
    case 'torrents/createCategory':
    case 'torrents/editCategory':
    case 'torrents/removeCategories':
      return reply(200);
    case 'torrents/fetchMetadata':
      return metadata ? reply(200, metadata) : reply(202, { hash: 'x' });
    case 'torrents/topPrio':
      return reply(409, 'Torrent queueing must be enabled');
    default:
      return reply(404, 'Not Found');
  }
}

const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
  const parsed = new URL(url);
  const path = parsed.pathname.replace(/^\/api\/v2\//, '');
  const form: Record<string, string> = {};
  if (typeof init.body === 'string') {
    for (const [key, value] of new URLSearchParams(init.body)) form[key] = value;
  }
  const call: Call = {
    path,
    method: init.method ?? 'GET',
    query: Object.fromEntries(parsed.searchParams),
    form,
    headers: (init.headers ?? {}) as Record<string, string>,
    credentials: init.credentials,
    body: init.body,
  };
  calls.push(call);
  return server(call);
});

function make() {
  return new QbittorrentTransport({
    url: 'https://qbt.example:443/',
    getConfig: () => config,
    onConnected: vi.fn(),
  });
}

const paths = () => calls.map((call) => call.path);
const last = () => calls[calls.length - 1];

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  calls = [];
  announces = {};
  trackerMessage = '';
  torrents = [torrent(HASH_A), torrent(HASH_B, { state: 'stoppedDL', progress: 0.4 })];
  prefs = { save_path: '/downloads', dl_limit: 0, up_limit: 512000, alt_dl_limit: 10240 };
  speedMode = '0';
  loggedIn = false;
  webApiVersion = '2.11.4';
  config = { authenticationRequired: true, login: '', password: 'qbt_key' };
  refuseAdd = false;
  serverWantsAuth = true;
  sentAt = new Map();
  ridCounter = 0;
  metadata = null;
  categories = {};
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('QbittorrentTransport — authentication', () => {
  it('sends an API key as a Bearer token, without cookies', async () => {
    await make().sendAction({ method: 'torrent-get', arguments: { fields: ['id'] } });
    expect(calls[0].headers.Authorization).toBe('Bearer qbt_key');
    expect(calls[0].credentials).toBe('omit');
    expect(calls[0].path).toBe('sync/maindata');
  });

  it('signs in with a username and password when the session is refused', async () => {
    config = { authenticationRequired: true, login: 'me', password: 'pass' };
    const response = await make().sendAction({
      method: 'torrent-get',
      arguments: { fields: ['id'] },
    });
    expect(paths()).toEqual(['sync/maindata', 'auth/login', 'sync/maindata']);
    expect(calls[2].credentials).toBe('include');
    expect((response.arguments.torrents as unknown[]).length).toBe(2);
  });

  it('reports a wrong password as 401', async () => {
    config = { authenticationRequired: true, login: 'me', password: 'nope' };
    await expect(
      make().sendAction({ method: 'torrent-get', arguments: { fields: ['id'] } })
    ).rejects.toMatchObject({ code: 'RESPONSE_IS_NOT_OK', status: 401 });
  });

  it('reports a server that wants a sign-in when none is set', async () => {
    config = { authenticationRequired: false, login: '', password: '' };
    await expect(
      make().sendAction({ method: 'torrent-get', arguments: { fields: ['id'] } })
    ).rejects.toMatchObject({ status: 403 });
  });
});

describe('QbittorrentTransport — the torrent list', () => {
  it('answers torrent-get in Transmission terms', async () => {
    const response = await make().sendAction({
      method: 'torrent-get',
      arguments: { fields: ['id'] },
    });
    expect(response.result).toBe('success');
    const [a, b] = response.arguments.torrents as Record<string, unknown>[];
    expect(a).toMatchObject({
      id: hashToId(HASH_A),
      hashString: HASH_A,
      status: TR_STATUS.SEED,
      totalSize: 2000,
      sizeWhenDone: 1000,
      percentDone: 1,
      rateUpload: 4800,
      eta: -1,
      labels: ['movies', 'linux'],
      isPrivate: true,
      downloadDir: '/downloads/',
      trackerStats: [{ seederCount: 10, leecherCount: 5 }],
    });
    expect(b).toMatchObject({ status: TR_STATUS.STOPPED, percentDone: 0.4, isFinished: false });
  });

  it('reports the torrents that left since the last list', async () => {
    const transport = make();
    await transport.sendAction({ method: 'torrent-get', arguments: { fields: ['id'] } });
    torrents = torrents.filter((t) => t.hash !== HASH_B);
    const response = await transport.sendAction({
      method: 'torrent-get',
      arguments: { fields: ['id'], ids: 'recently-active' },
    });
    expect(response.arguments.removed).toEqual([hashToId(HASH_B)]);
  });

  it('reads files, peers, trackers and properties for one torrent', async () => {
    const transport = make();
    await transport.sendAction({ method: 'torrent-get', arguments: { fields: ['id'] } });
    const id = hashToId(HASH_A);

    const files = await transport.sendAction({
      method: 'torrent-get',
      arguments: { fields: ['id', 'files', 'fileStats'], ids: [id] },
    });
    const [withFiles] = files.arguments.torrents as Record<string, unknown>[];
    expect(withFiles.files).toEqual([
      { name: 'dir/a.mkv', length: 100, bytesCompleted: 50 },
      { name: 'dir/b.nfo', length: 10, bytesCompleted: 0 },
    ]);
    expect(withFiles.fileStats).toMatchObject([
      { wanted: true, priority: 0 },
      { wanted: false, priority: 0 },
    ]);

    const peers = await transport.sendAction({
      method: 'torrent-get',
      arguments: { fields: ['id', 'peers'], ids: [id] },
    });
    const [withPeers] = peers.arguments.torrents as Record<string, unknown>[];
    expect(withPeers.peers).toEqual([
      expect.objectContaining({
        address: '1.2.3.4',
        clientName: 'qBittorrent 5.1',
        rateToClient: 10,
        rateToPeer: 20,
        isEncrypted: true,
        isUTP: true,
      }),
    ]);

    const details = await transport.sendAction({
      method: 'torrent-get',
      arguments: { fields: ['id', 'comment', 'trackerList', 'trackerStats'], ids: [id] },
    });
    const [withDetails] = details.arguments.torrents as Record<string, unknown>[];
    expect(withDetails).toMatchObject({
      comment: 'hello',
      creator: 'mktorrent',
      pieceCount: 40,
      secondsDownloading: 400,
      trackerList: 'https://t1/announce\n\nhttps://t2/announce',
    });
    // The DHT pseudo-tracker is not a tracker
    expect((withDetails.trackerStats as unknown[]).length).toBe(2);
  });
});

describe('QbittorrentTransport — actions', () => {
  it('stops with the 5.0 names, and with the old ones before', async () => {
    await make().sendAction({ method: 'torrent-stop', arguments: { ids: [HASH_A] } });
    expect(paths()).toContain('torrents/stop');
    expect(calls.find((call) => call.path === 'torrents/stop')?.form.hashes).toBe(HASH_A);

    calls = [];
    webApiVersion = '2.9.3';
    await make().sendAction({ method: 'torrent-start', arguments: { ids: [HASH_A] } });
    expect(paths()).toContain('torrents/resume');
  });

  it('finds a numeric id by its hash', async () => {
    await make().sendAction({ method: 'torrent-verify', arguments: { ids: [hashToId(HASH_B)] } });
    expect(last()).toMatchObject({ path: 'torrents/recheck', form: { hashes: HASH_B } });
  });

  it('removes with or without the data', async () => {
    const transport = make();
    await transport.sendAction({ method: 'torrent-remove', arguments: { ids: [HASH_A] } });
    expect(last()?.form).toEqual({ hashes: HASH_A, deleteFiles: 'false' });
    await transport.sendAction({
      method: 'torrent-remove',
      arguments: { ids: [HASH_B], 'delete-local-data': true },
    });
    expect(last()?.form).toEqual({ hashes: HASH_B, deleteFiles: 'true' });
  });

  it('turns labels into tags, removing the ones left out', async () => {
    const transport = make();
    await transport.sendAction({ method: 'torrent-get', arguments: { fields: ['id'] } });
    await transport.sendAction({
      method: 'torrent-set',
      arguments: { ids: [HASH_A], labels: ['movies', 'hd'] },
    });
    expect(calls.find((c) => c.path === 'torrents/removeTags')?.form).toEqual({
      hashes: HASH_A,
      tags: 'linux',
    });
    expect(calls.find((c) => c.path === 'torrents/addTags')?.form).toEqual({
      hashes: HASH_A,
      tags: 'movies,hd',
    });
  });

  it('leaves excluded files alone when a priority is set', async () => {
    await make().sendAction({
      method: 'torrent-set',
      arguments: { ids: [HASH_A], 'priority-high': [0, 1] },
    });
    expect(calls.find((c) => c.path === 'torrents/filePrio')?.form).toEqual({
      hash: HASH_A,
      id: '0',
      priority: '6',
    });
  });

  it('includes and excludes files', async () => {
    await make().sendAction({
      method: 'torrent-set',
      arguments: { ids: [HASH_A], 'files-unwanted': [0] },
    });
    expect(calls.find((c) => c.path === 'torrents/filePrio')?.form).toEqual({
      hash: HASH_A,
      id: '0',
      priority: '0',
    });
  });

  it('sets per-torrent speed limits in bytes', async () => {
    await make().sendAction({
      method: 'torrent-set',
      arguments: {
        ids: [HASH_A],
        downloadLimited: true,
        downloadLimit: 500,
        uploadLimited: false,
        uploadLimit: 100,
      },
    });
    expect(calls.find((c) => c.path === 'torrents/setDownloadLimit')?.form.limit).toBe('512000');
    expect(calls.find((c) => c.path === 'torrents/setUploadLimit')?.form.limit).toBe('0');
  });

  it('edits the tracker list by difference', async () => {
    await make().sendAction({
      method: 'torrent-set',
      arguments: { ids: [HASH_A], trackerList: 'https://t1/announce\n\nhttps://t3/announce' },
    });
    expect(calls.find((c) => c.path === 'torrents/removeTrackers')?.form.urls).toBe(
      'https://t2/announce'
    );
    expect(calls.find((c) => c.path === 'torrents/addTrackers')?.form.urls).toBe(
      'https://t3/announce'
    );
  });

  it('says why the queue cannot be ordered', async () => {
    await expect(
      make().sendAction({ method: 'queue-move-top', arguments: { ids: [HASH_A] } })
    ).rejects.toMatchObject({ code: 'TRANSMISSION_ERROR' });
  });
});

describe('QbittorrentTransport — adding', () => {
  const magnet = (hash: string) => `magnet:?xt=urn:btih:${hash}&dn=My%20Name`;

  it('adds a magnet and names the torrent it became', async () => {
    const hash = 'c'.repeat(40);
    const response = await make().sendAction({
      method: 'torrent-add',
      arguments: { filename: magnet(hash), 'download-dir': '/movies', paused: true, labels: ['x'] },
    });
    const add = calls.find((c) => c.path === 'torrents/add');
    const form = add?.body as FormData;
    expect(form.get('urls')).toBe(magnet(hash));
    expect(form.get('savepath')).toBe('/movies');
    expect(form.get('stopped')).toBe('true');
    expect(form.get('tags')).toBe('x');
    expect(response.arguments['torrent-added']).toEqual({
      id: hashToId(hash),
      name: 'new one',
      hashString: hash,
    });
  });

  it('reports a torrent that is already there, without adding it', async () => {
    const response = await make().sendAction({
      method: 'torrent-add',
      arguments: { filename: magnet(HASH_A) },
    });
    expect(paths()).not.toContain('torrents/add');
    expect(response.arguments['torrent-duplicate']).toMatchObject({ hashString: HASH_A });
  });

  it('says so when qBittorrent refuses it', async () => {
    refuseAdd = true;
    await expect(
      make().sendAction({ method: 'torrent-add', arguments: { filename: magnet('d'.repeat(40)) } })
    ).rejects.toMatchObject({ code: 'TRANSMISSION_ERROR' });
  });
});

describe('QbittorrentTransport — the session', () => {
  it('answers session-get, at feature level 18', async () => {
    const transport = make();
    const response = await transport.sendAction({ method: 'session-get' });
    expect(transport.rpcVersion).toBe(18);
    expect(response.arguments).toMatchObject({
      version: 'qBittorrent v5.1.2',
      'download-dir': '/downloads',
      'download-dir-free-space': 1073741824,
      'speed-limit-down-enabled': false,
      'speed-limit-up-enabled': true,
      'speed-limit-up': 500,
      'alt-speed-enabled': false,
      'alt-speed-down': 10,
    });
  });

  it('remembers a limit that is switched off, to switch it back on', async () => {
    const transport = make();
    await transport.sendAction({ method: 'session-get' });
    await transport.sendAction({
      method: 'session-set',
      arguments: { 'speed-limit-up-enabled': false },
    });
    expect(prefs.up_limit).toBe(0);
    const off = await transport.sendAction({ method: 'session-get' });
    expect(off.arguments).toMatchObject({ 'speed-limit-up': 500, 'speed-limit-up-enabled': false });
    await transport.sendAction({
      method: 'session-set',
      arguments: { 'speed-limit-up-enabled': true },
    });
    expect(prefs.up_limit).toBe(512000);
  });

  it('switches the alternative limits with their own toggle', async () => {
    await make().sendAction({ method: 'session-set', arguments: { 'alt-speed-enabled': true } });
    expect(speedMode).toBe('1');
    expect(paths()).not.toContain('app/setPreferences');
  });

  it('answers session-stats and free-space', async () => {
    const transport = make();
    const stats = await transport.sendAction({ method: 'session-stats' });
    expect(stats.arguments['current-stats']).toMatchObject({
      downloadedBytes: 30,
      uploadedBytes: 40,
    });
    expect(stats.arguments['cumulative-stats']).toMatchObject({
      downloadedBytes: 5,
      uploadedBytes: 6,
    });
    const free = await transport.sendAction({ method: 'free-space', arguments: { path: '/x' } });
    expect(free.arguments['size-bytes']).toBe(1073741824);
  });

  it('has no bandwidth groups, and says so without failing', async () => {
    const response = await make().sendAction({ method: 'group-get' });
    expect(response.arguments).toEqual({ group: [] });
  });
});

describe('infoHash', () => {
  // d8:announce3:url4:infod6:lengthi1e4:name3:abc12:piece lengthi16384e6:pieces0:ee
  const file = new TextEncoder().encode(
    'd8:announce3:url4:infod6:lengthi1e4:name3:abc12:piece lengthi16384e6:pieces0:ee'
  );

  it('hashes the info dictionary of a .torrent', async () => {
    const info = new TextEncoder().encode(
      'd6:lengthi1e4:name3:abc12:piece lengthi16384e6:pieces0:e'
    );
    const digest = await crypto.subtle.digest('SHA-1', info);
    const expected = Array.from(new Uint8Array(digest), (b) =>
      b.toString(16).padStart(2, '0')
    ).join('');
    expect(await torrentInfoHash(file)).toBe(expected);
    expect(findName(file)).toBe('abc');
  });

  it('reads the hash and name of a magnet, hex or base32', () => {
    expect(magnetInfo(`magnet:?xt=urn:btih:${'A'.repeat(40)}&dn=Some+Name`)).toEqual({
      hash: 'a'.repeat(40),
      name: 'Some Name',
    });
    // 32 base32 characters are the same 160 bits
    expect(magnetInfo('magnet:?xt=urn:btih:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA').hash).toBe(
      '0'.repeat(40)
    );
  });

  it('is not fooled by something that is not a torrent', async () => {
    expect(await torrentInfoHash(new TextEncoder().encode('<html>'))).toBeNull();
  });
});

describe('toServerFolders', () => {
  it('lists the categories as folders, under the default path when they have none', async () => {
    const { toServerFolders } = await import('../mapping');
    expect(
      toServerFolders('/mnt/download/', {
        movies: { name: 'movies', savePath: '/mnt/movies' },
        tv: { name: 'tv', savePath: '' },
        same: { name: 'same', savePath: '/mnt/download' },
      })
    ).toEqual([
      { name: 'movies', path: '/mnt/movies' },
      { name: 'tv', path: '/mnt/download/tv' },
    ]);
  });
});

describe('QbittorrentTransport — folders and free space', () => {
  it('sends the categories with the session', async () => {
    const original = fetchMock.getMockImplementation();
    fetchMock.mockImplementation(async (url: string, init: RequestInit) => {
      if (url.includes('torrents/categories')) {
        return new Response(JSON.stringify({ films: { name: 'films', savePath: '/data/films' } }));
      }
      return original!(url, init);
    });
    const response = await make().sendAction({ method: 'session-get' });
    fetchMock.mockImplementation(original!);
    expect(response.arguments['qbt-folders']).toEqual([{ name: 'films', path: '/data/films' }]);
  });
});

describe('QbittorrentTransport — settings that qBittorrent keeps its own way', () => {
  const session = async (transport: QbittorrentTransport) =>
    (await transport.sendAction({ method: 'session-get' })).arguments;
  const set = (transport: QbittorrentTransport, args: Record<string, unknown>) =>
    transport.sendAction({ method: 'session-set', arguments: args });

  it('reads the deletion of .torrent files, which is a number', async () => {
    prefs.auto_delete_mode = 1;
    expect((await session(make()))['trash-original-torrent-files']).toBe(true);
    prefs.auto_delete_mode = 0;
    expect((await session(make()))['trash-original-torrent-files']).toBe(false);
  });

  it('gives the port back when it is not random any more', async () => {
    const transport = make();
    prefs.listen_port = 51234;
    await session(transport);
    // What qBittorrent does with random_port: true
    prefs.listen_port = 0;
    expect((await session(transport))['peer-port']).toBe(51234);
    await set(transport, { 'peer-port-random-on-start': false });
    expect(prefs.listen_port).toBe(51234);
  });

  it('switches a speed limit on although it never had a value', async () => {
    const transport = make();
    prefs.up_limit = 0;
    await session(transport);
    await set(transport, { 'speed-limit-up-enabled': true });
    expect(prefs.up_limit).toBeGreaterThan(0);
  });

  it('names the start of added torrents as every version does', async () => {
    await set(make(), { 'start-added-torrents': false });
    expect(prefs).toMatchObject({ add_stopped_enabled: true, start_paused_enabled: true });
  });
});

describe('QbittorrentTransport — trackers of the list', () => {
  const poll = async (transport: QbittorrentTransport) =>
    (
      await transport.sendAction({
        method: 'torrent-get',
        arguments: { fields: ['id'], ids: 'recently-active' },
      })
    ).arguments.torrents as Record<string, unknown>[];

  it('gives each torrent the hosts it announces to', async () => {
    announces = {
      'https://one.org/announce?key=x': [HASH_A],
      'udp://two.net:6969/announce': [HASH_A, HASH_B],
    };
    const list = await poll(make());
    expect(list.map((entry) => entry.trackerHosts)).toEqual([['one.org', 'two.net'], ['two.net']]);
  });

  it('names all of them to the seeding rules, the one in use or not', async () => {
    announces = {
      'https://one.org/announce?key=x': [HASH_A],
      'udp://two.net:6969/announce': [HASH_A],
    };
    torrents = [torrent(HASH_A, { tracker: '' })];
    const { arguments: answer } = await make().sendAction({
      method: 'torrent-get',
      arguments: { fields: ['hashString', 'trackers'] },
    });
    expect((answer.torrents as Record<string, unknown>[])[0].trackers).toEqual([
      { announce: 'http://one.org' },
      { announce: 'http://two.net' },
    ]);
  });

  it('leaves the list what changed while something else read all torrents', async () => {
    torrents = [torrent(HASH_A), torrent(HASH_B)];
    const transport = make();
    await poll(transport);
    torrents = [torrent(HASH_A, { name: 'renamed' })];
    // As a seeding rule does, between two polls
    await transport.sendAction({
      method: 'torrent-get',
      arguments: { fields: ['hashString'] },
    });
    const { arguments: answer } = await transport.sendAction({
      method: 'torrent-get',
      arguments: { fields: ['id'], ids: 'recently-active' },
    });
    expect(answer.torrents).toMatchObject([{ name: 'renamed' }]);
    expect(answer.removed).toHaveLength(1);
  });

  it('learns which ones their tracker does not know, and shows it with the next poll', async () => {
    trackerMessage = 'Unregistered torrent';
    torrents = [torrent(HASH_A, { has_tracker_error: true }), torrent(HASH_B)];
    const transport = make();
    expect((await poll(transport))[0].trackerIssue).toBe('error');
    await vi.waitFor(() => expect(paths()).toContain('torrents/trackers'));
    await new Promise((resolve) => setTimeout(resolve, 0));
    const [changed] = await poll(transport);
    expect(changed).toMatchObject({ hashString: HASH_A, trackerIssue: 'unregistered' });
    // Asked once, not with every poll
    await poll(transport);
    expect(paths().filter((path) => path === 'torrents/trackers')).toHaveLength(1);
  });

  it('keeps what only the sync tells when one torrent is read again', async () => {
    torrents = [torrent(HASH_A, { has_tracker_warning: true })];
    const transport = make();
    await poll(transport);
    torrents = [torrent(HASH_A)];
    const { arguments: answer } = await transport.sendAction({
      method: 'torrent-get',
      arguments: { fields: ['id'], ids: [HASH_A] },
    });
    expect((answer.torrents as Record<string, unknown>[])[0].trackerIssue).toBe('warning');
  });
});

describe('QbittorrentTransport — incremental sync', () => {
  it('reads the list from sync/maindata, then only what changed', async () => {
    const transport = make();
    const first = await transport.sendAction({
      method: 'torrent-get',
      arguments: { fields: ['id'], ids: 'recently-active' },
    });
    expect((first.arguments.torrents as unknown[]).length).toBe(2);

    torrents = [torrents[0], { ...torrents[1], dlspeed: 777 }];
    const second = await transport.sendAction({
      method: 'torrent-get',
      arguments: { fields: ['id'], ids: 'recently-active' },
    });
    const changed = second.arguments.torrents as Record<string, unknown>[];
    // Only the torrent that moved, whole: the delta is merged into the cache
    expect(changed).toHaveLength(1);
    expect(changed[0]).toMatchObject({ hashString: HASH_B, rateDownload: 777, totalSize: 2000 });
    expect(second.arguments.removed).toEqual([]);
    expect(calls.filter((c) => c.path === 'sync/maindata').map((c) => c.query.rid)).toEqual([
      '0',
      '1',
    ]);
    expect(paths()).not.toContain('torrents/info');
  });

  it('keeps for the list what a session poll saw change', async () => {
    const transport = make();
    await transport.sendAction({ method: 'torrent-get', arguments: { fields: ['id'] } });
    torrents = [{ ...torrents[0], upspeed: 1 }, torrents[1]];
    await transport.sendAction({ method: 'session-stats' });
    const response = await transport.sendAction({
      method: 'torrent-get',
      arguments: { fields: ['id'], ids: 'recently-active' },
    });
    expect((response.arguments.torrents as Record<string, unknown>[])[0]).toMatchObject({
      hashString: HASH_A,
      rateUpload: 1,
    });
  });

  it('passes on what qBittorrent has and Transmission does not', async () => {
    torrents = [
      torrent(HASH_A, {
        state: 'forcedUP',
        category: 'films',
        auto_tmm: true,
        f_l_piece_prio: true,
        super_seeding: false,
        force_start: true,
        availability: 2.5,
        time_active: 3600,
        isPrivate: false,
      }),
    ];
    const response = await make().sendAction({ method: 'torrent-get', arguments: {} });
    expect((response.arguments.torrents as unknown[])[0]).toMatchObject({
      qbState: 'forcedUP',
      category: 'films',
      autoTMM: true,
      firstLastPiecePrio: true,
      superSeeding: false,
      forceStart: true,
      availability: 2.5,
      timeActive: 3600,
      // 5.0's name wins over the old one
      isPrivate: false,
    });
  });
});

describe("QbittorrentTransport — qBittorrent's own switches", () => {
  const set = async (args: Record<string, unknown>) => {
    const transport = make();
    await transport.sendAction({ method: 'torrent-get', arguments: { fields: ['id'] } });
    calls = [];
    await transport.sendAction({ method: 'torrent-set', arguments: { ids: [HASH_A], ...args } });
  };

  it('sets the category through the group slot', async () => {
    await set({ group: 'films' });
    expect(last()).toMatchObject({
      path: 'torrents/setCategory',
      form: { hashes: HASH_A, category: 'films' },
    });
  });

  it('toggles first and last pieces only where they differ', async () => {
    await set({ 'qbt-firstLastPiecePrio': true });
    expect(last()).toMatchObject({
      path: 'torrents/toggleFirstLastPiecePrio',
      form: { hashes: HASH_A },
    });
    await set({ 'qbt-firstLastPiecePrio': false });
    expect(paths()).not.toContain('torrents/toggleFirstLastPiecePrio');
  });

  it('sets super seeding, automatic management and force start', async () => {
    await set({ 'qbt-superSeeding': true, 'qbt-autoTMM': false, 'qbt-forceStart': true });
    expect(calls.map((c) => [c.path, c.form])).toEqual([
      ['torrents/setSuperSeeding', { hashes: HASH_A, value: 'true' }],
      ['torrents/setAutoManagement', { hashes: HASH_A, enable: 'false' }],
      ['torrents/setForceStart', { hashes: HASH_A, value: 'true' }],
    ]);
  });

  it('sends the three share limits together, and keeps what it sent', async () => {
    const transport = make();
    await transport.sendAction({ method: 'torrent-get', arguments: { fields: ['id'] } });
    calls = [];
    await transport.sendAction({
      method: 'torrent-set',
      arguments: { ids: [HASH_A], seedRatioMode: 1, seedRatioLimit: 1.5, seedIdleMode: 0 },
    });
    await transport.sendAction({
      method: 'torrent-set',
      arguments: { ids: [HASH_A], 'qbt-seedingTimeLimit': 600 },
    });
    const kept = { shareLimitAction: 'Default', shareLimitsMode: 'Default' };
    expect(calls.filter((c) => c.path === 'torrents/setShareLimits').map((c) => c.form)).toEqual([
      {
        hashes: HASH_A,
        ratioLimit: '1.5',
        seedingTimeLimit: '-2',
        inactiveSeedingTimeLimit: '-2',
        ...kept,
      },
      // The ratio just set is not put back by the second change
      {
        hashes: HASH_A,
        ratioLimit: '1.5',
        seedingTimeLimit: '600',
        inactiveSeedingTimeLimit: '-2',
        ...kept,
      },
    ]);
  });

  it("adds with qBittorrent's options", async () => {
    await make().sendAction({
      method: 'torrent-add',
      arguments: {
        filename: `magnet:?xt=urn:btih:${'d'.repeat(40)}`,
        'qbt-category': 'films',
        'qbt-contentLayout': 'NoSubfolder',
        'qbt-skipChecking': true,
        'qbt-firstLastPiecePrio': true,
        'qbt-addToTopOfQueue': true,
      },
    });
    const form = calls.find((c) => c.path === 'torrents/add')?.body as FormData;
    expect(form.get('category')).toBe('films');
    expect(form.get('contentLayout')).toBe('NoSubfolder');
    expect(form.get('skip_checking')).toBe('true');
    expect(form.get('firstLastPiecePrio')).toBe('true');
    expect(form.get('addToTopOfQueue')).toBe('true');
  });
});

describe("mapping — qBittorrent's own settings", () => {
  it('reads and writes the seeding time, the share action and the add defaults', () => {
    const settings = toSessionSettings(
      {
        max_seeding_time: 120,
        max_seeding_time_enabled: true,
        max_ratio_act: 3,
        auto_tmm_enabled: true,
        torrent_content_layout: 'Subfolder',
        add_to_top_of_queue: true,
        max_active_torrents: 8,
      },
      { version: 'v5.1.2', altSpeedEnabled: false }
    );
    expect(settings).toMatchObject({
      'qbt-seeding-time-limit': 120,
      'qbt-seeding-time-limit-enabled': true,
      'qbt-share-limit-action': 'removeWithFiles',
      'qbt-auto-tmm': true,
      'qbt-content-layout': 'Subfolder',
      'qbt-add-to-top-of-queue': true,
      'qbt-max-active-torrents': 8,
    });
    expect(
      toPreferences({
        'qbt-seeding-time-limit': 60,
        'qbt-seeding-time-limit-enabled': false,
        'qbt-share-limit-action': 'superSeeding',
        'qbt-content-layout': 'Bogus',
        'qbt-max-active-torrents': 4,
      }).prefs
    ).toEqual({
      max_ratio_act: 2,
      max_active_torrents: 4,
    });
  });
});

describe('QbittorrentTransport — what 5.2 and later ask for', () => {
  const setPrefs = () =>
    calls.filter((c) => c.path === 'app/setPreferences').map((c) => JSON.parse(c.form.json));

  it('sends back the action and the mode a torrent has', async () => {
    torrents = [torrent(HASH_A, { share_limit_action: 'Remove', share_limits_mode: 'MatchAll' })];
    const transport = make();
    await transport.sendAction({ method: 'torrent-get', arguments: {} });
    await transport.sendAction({
      method: 'torrent-set',
      arguments: { ids: [HASH_A], seedRatioMode: 1, seedRatioLimit: 2 },
    });
    expect(last().form).toMatchObject({
      shareLimitAction: 'Remove',
      shareLimitsMode: 'MatchAll',
    });
  });

  it('switches a global share limit on with its value, never alone', async () => {
    // Off, 5.x gives -1. The switch alone means 0 to 4.x: everything stops
    prefs = { ...prefs, max_ratio: -1, max_ratio_enabled: false };
    const transport = make();
    const session = await transport.sendAction({ method: 'session-get' });
    expect(session.arguments).toMatchObject({ seedRatioLimit: 2, seedRatioLimited: false });
    await transport.sendAction({ method: 'session-set', arguments: { seedRatioLimited: true } });
    await transport.sendAction({ method: 'session-set', arguments: { seedRatioLimited: false } });
    expect(setPrefs()).toEqual([
      { max_ratio_enabled: true, max_ratio: 2 },
      { max_ratio_enabled: false },
    ]);
  });

  it('does not switch a limit on by changing the value of one that is off', async () => {
    const transport = make();
    await transport.sendAction({ method: 'session-get' });
    await transport.sendAction({ method: 'session-set', arguments: { seedRatioLimit: 5 } });
    expect(setPrefs()).toEqual([]);
  });

  it('asks to skip the check under both names', async () => {
    await make().sendAction({
      method: 'torrent-add',
      arguments: { filename: `magnet:?xt=urn:btih:${'d'.repeat(40)}`, 'qbt-skipChecking': true },
    });
    const form = calls.find((c) => c.path === 'torrents/add')?.body as FormData;
    expect([form.get('skip_checking'), form.get('seedMode')]).toEqual(['true', 'true']);
  });
});

describe('QbittorrentTransport — choosing files before adding', () => {
  const magnet = `magnet:?xt=urn:btih:${'d'.repeat(40)}`;

  it('says a magnet is pending, then lists its files', async () => {
    const transport = make();
    const preview = () =>
      transport.sendAction({ method: 'qbt-preview', arguments: { filename: magnet } });
    expect((await preview()).arguments).toEqual({ pending: true });
    metadata = {
      info: {
        name: 'x',
        files: [
          { path: 'x/a', length: 5 },
          { path: 'x/b', length: 6, priority: 0 },
        ],
      },
    };
    expect((await preview()).arguments.files).toEqual([
      { name: 'x/a', size: 5 },
      { name: 'x/b', size: 6, excluded: true },
    ]);
  });

  it('does not ask a server that cannot', async () => {
    webApiVersion = '2.9.3';
    await expect(
      make().sendAction({ method: 'qbt-preview', arguments: { filename: magnet } })
    ).rejects.toThrow(/5\.2/);
  });
  // webApiVersion in the fake is 2.11.4: raised for the test above it
  beforeEach(() => {
    webApiVersion = '2.16.2';
  });

  it('adds a magnet with a priority for every file, and its limits in bytes', async () => {
    await make().sendAction({
      method: 'torrent-add',
      arguments: { filename: magnet, 'files-unwanted': [1], 'qbt-fileCount': 3, downloadLimit: 2 },
    });
    const form = calls.find((c) => c.path === 'torrents/add')?.body as FormData;
    expect(form.get('filePriorities')).toBe('1,0,1');
    expect(form.get('dlLimit')).toBe('2048');
  });
});

describe('listTorrentFiles', () => {
  const bytes = (text: string) => new TextEncoder().encode(text);

  it('lists the files as qBittorrent numbers them, without the padding', () => {
    const torrentFile =
      'd4:infod5:filesld6:lengthi5e4:pathl3:sub5:a.mkveed4:attr1:p6:lengthi9e4:pathl4:.pad1:9eed6:lengthi7e4:pathl5:b.nfoeee4:name3:diree';
    expect(listTorrentFiles(bytes(torrentFile))).toEqual({
      name: 'dir',
      files: [
        { name: 'dir/sub/a.mkv', size: 5 },
        { name: 'dir/b.nfo', size: 7 },
      ],
    });
  });

  it('is not fooled by something else', () => {
    expect(listTorrentFiles(bytes('<html>'))).toBeNull();
    expect(listTorrentFiles(bytes('d4:infod4:namel'))).toBeNull();
  });
});
