/**
 * qBittorrent WebUI API data, turned into the shapes Transmission's RPC gives.
 *
 * Pure functions only: no fetch, no storage, no clock. The rest of the add-on
 * was written for Transmission, and this file is where the two vocabularies
 * meet, so it can be tested on its own.
 */

/** Transmission's tr_torrent_activity */
export const TR_STATUS = {
  STOPPED: 0,
  CHECK_WAIT: 1,
  CHECK: 2,
  DOWNLOAD_WAIT: 3,
  DOWNLOAD: 4,
  SEED_WAIT: 5,
  SEED: 6,
} as const;

/** Transmission's tr_stat_errtype: 3 is a local error */
export const TR_ERROR_LOCAL = 3;

/**
 * The unit of a speed limit as the add-on holds it. qBittorrent takes bytes/s
 * but keeps its limits in KiB/s, rounding anything else down: with 1000, a
 * limit of 777 came back as 776. In KiB/s it comes back as it was set, and
 * the number is the one qBittorrent's own interface shows.
 */
export const SPEED_UNIT = 1024;

/** qBittorrent's "infinite" ETA: 100 days in seconds */
const QB_ETA_INFINITY = 8640000;

/** A torrent as /api/v2/torrents/info lists it (the fields read here) */
export interface QbTorrent {
  hash: string;
  name: string;
  state: string;
  size: number;
  total_size: number;
  progress: number;
  downloaded: number;
  uploaded: number;
  dlspeed: number;
  upspeed: number;
  eta: number;
  num_seeds: number;
  num_leechs: number;
  num_complete: number;
  num_incomplete: number;
  priority: number;
  added_on: number;
  completion_on: number;
  last_activity: number;
  save_path: string;
  ratio: number;
  ratio_limit: number;
  seeding_time?: number;
  seeding_time_limit: number;
  inactive_seeding_time_limit?: number;
  /** Default, Stop, Remove, ...: from WebAPI 2.12 */
  share_limit_action?: string;
  /** Default, MatchAny, MatchAll: from WebAPI 2.15.3 */
  share_limits_mode?: string;
  /** From WebAPI 2.11.7, in sync/maindata only */
  has_tracker_warning?: boolean;
  has_tracker_error?: boolean;
  has_other_announce_error?: boolean;
  /** Why it failed: from WebAPI 2.17 */
  error?: string;
  time_active?: number;
  tags: string;
  category: string;
  tracker: string;
  seq_dl: boolean;
  force_start: boolean;
  private?: boolean;
  /** qBittorrent 5.0 renamed it */
  isPrivate?: boolean;
  has_metadata?: boolean;
  auto_tmm?: boolean;
  f_l_piece_prio?: boolean;
  super_seeding?: boolean;
  /** Distributed copies in the swarm; -1 when not known */
  availability?: number;
  popularity?: number;
  content_path?: string;
  /** Where it lies until it is complete, when that is elsewhere */
  download_path?: string;
  /** Seconds to the next announce */
  reannounce?: number;
  dl_limit: number;
  up_limit: number;
  amount_left?: number;
  comment?: string;
  magnet_uri?: string;
  /** Not qBittorrent's: the hosts it announces to, and whether they know it */
  tracker_hosts?: string[];
  unregistered?: boolean;
}

/**
 * A stable numeric id for a torrent. The stores key torrents by number, the
 * way Transmission numbers them; qBittorrent only has the hash. The first 13
 * hex digits fit a JavaScript integer exactly (16^13 < 2^53) and stay the same
 * across restarts, which Transmission's own ids do not even promise.
 */
export function hashToId(hash: string): number {
  return parseInt(hash.slice(0, 13), 16);
}

export function stateToStatus(state: string): number {
  switch (state) {
    case 'uploading':
    case 'stalledUP':
    case 'forcedUP':
      return TR_STATUS.SEED;
    case 'queuedUP':
      return TR_STATUS.SEED_WAIT;
    case 'downloading':
    case 'stalledDL':
    case 'metaDL':
    case 'forcedMetaDL':
    case 'forcedDL':
    case 'allocating':
    case 'moving':
      return TR_STATUS.DOWNLOAD;
    case 'queuedDL':
      return TR_STATUS.DOWNLOAD_WAIT;
    case 'checkingUP':
    case 'checkingDL':
    case 'checkingResumeData':
      return TR_STATUS.CHECK;
    default:
      // pausedDL/pausedUP (before 5.0), stoppedDL/stoppedUP, error,
      // missingFiles, unknown
      return TR_STATUS.STOPPED;
  }
}

function errorOf(state: string, reason = ''): { error: number; errorString: string } {
  if (state === 'error')
    return { error: TR_ERROR_LOCAL, errorString: reason || 'qBittorrent reports an error' };
  if (state === 'missingFiles') return { error: TR_ERROR_LOCAL, errorString: 'Missing files' };
  return { error: 0, errorString: '' };
}

export function splitTags(tags: string): string[] {
  return tags
    ? tags
        .split(',')
        .map((tag) => tag.trim())
        .filter(Boolean)
    : [];
}

/** Transmission's seedRatioMode: 0 global, 1 this torrent's own, 2 unlimited */
export function ratioModeOf(limit: number): number {
  if (limit === -2) return 0;
  if (limit < 0) return 2;
  return 1;
}

/** The fields of one torrent, as Transmission's torrent-get names them */
export function toTransmissionTorrent(t: QbTorrent): Record<string, unknown> {
  const status = stateToStatus(t.state);
  const checking = status === TR_STATUS.CHECK;
  const eta = t.eta >= QB_ETA_INFINITY || t.eta < 0 ? -1 : t.eta;
  const stopped = status === TR_STATUS.STOPPED;
  const seedsSwarm = Math.max(0, t.num_complete ?? 0);
  const peersSwarm = Math.max(0, t.num_incomplete ?? 0);
  return {
    id: hashToId(t.hash),
    hashString: t.hash,
    name: t.name,
    totalSize: t.total_size,
    sizeWhenDone: t.size,
    percentDone: checking ? 0 : t.progress,
    recheckProgress: checking ? t.progress : 0,
    downloadedEver: t.downloaded,
    uploadedEver: t.uploaded,
    rateUpload: t.upspeed,
    rateDownload: t.dlspeed,
    eta: stopped ? -1 : eta,
    etaIdle: -1,
    peersSendingToUs: t.num_seeds,
    peersGettingFromUs: t.num_leechs,
    peersConnected: t.num_seeds + t.num_leechs,
    // qBittorrent's queue starts at 1, and 0 means "not in the queue"
    queuePosition: t.priority > 0 ? t.priority - 1 : 1_000_000,
    addedDate: t.added_on,
    doneDate: t.completion_on > 0 ? t.completion_on : 0,
    activityDate: t.last_activity > 0 ? t.last_activity : 0,
    startDate: 0,
    editDate: 0,
    downloadDir: t.save_path,
    status,
    ...errorOf(t.state, t.error),
    uploadRatio: t.ratio,
    isStalled: t.state === 'stalledDL' || t.state === 'stalledUP',
    isPrivate: t.isPrivate ?? t.private ?? false,
    // Transmission's "finished": done and stopped because a limit was reached
    isFinished: stopped && t.progress >= 1,
    metadataPercentComplete:
      t.has_metadata === false || t.state === 'metaDL' || t.state === 'forcedMetaDL' ? 0 : 1,
    labels: splitTags(t.tags),
    // qBittorrent's own fields: its state names, the category and the
    // per-torrent switches Transmission does not have
    qbState: t.state,
    category: t.category ?? '',
    autoTMM: t.auto_tmm ?? false,
    firstLastPiecePrio: t.f_l_piece_prio ?? false,
    superSeeding: t.super_seeding ?? false,
    forceStart: t.force_start ?? false,
    availability: typeof t.availability === 'number' ? t.availability : -1,
    timeActive: t.time_active ?? 0,
    popularity: typeof t.popularity === 'number' ? t.popularity : -1,
    contentPath: t.content_path ?? '',
    reannounceIn: t.reannounce ?? 0,
    seedingTimeLimit: t.seeding_time_limit ?? -2,
    trackerHosts: t.tracker_hosts,
    trackerIssue: t.unregistered
      ? 'unregistered'
      : t.has_tracker_error || t.has_other_announce_error
        ? 'error'
        : t.has_tracker_warning
          ? 'warning'
          : '',
    bandwidthPriority: 0,
    sequential_download: t.seq_dl,
    // The swarm counts the tracker scraped. Transmission gives one entry per
    // tracker; the add-on takes the largest, so a single one is enough.
    trackerStats: [{ seederCount: seedsSwarm, leecherCount: peersSwarm }],
    // All of them: `tracker` is only the one in use, and empty while none answers
    trackers: t.tracker_hosts?.length
      ? t.tracker_hosts.map((host) => ({ announce: `http://${host}` }))
      : t.tracker
        ? [{ announce: t.tracker }]
        : [],
    secondsSeeding: t.seeding_time ?? 0,
    seedRatioLimit: t.ratio_limit >= 0 ? t.ratio_limit : 0,
    seedRatioMode: ratioModeOf(t.ratio_limit),
    seedIdleLimit:
      t.inactive_seeding_time_limit !== undefined && t.inactive_seeding_time_limit >= 0
        ? t.inactive_seeding_time_limit
        : 0,
    seedIdleMode: ratioModeOf(t.inactive_seeding_time_limit ?? -2),
    downloadLimited: t.dl_limit > 0,
    downloadLimit: t.dl_limit > 0 ? Math.round(t.dl_limit / SPEED_UNIT) : 0,
    uploadLimited: t.up_limit > 0,
    uploadLimit: t.up_limit > 0 ? Math.round(t.up_limit / SPEED_UNIT) : 0,
    honorsSessionLimits: true,
    comment: t.comment ?? '',
    magnetLink: t.magnet_uri,
  };
}

/** A tracker as /api/v2/torrents/trackers lists it */
export interface QbTracker {
  url: string;
  tier: number;
  status: number;
  num_seeds: number;
  num_leeches: number;
  num_downloaded: number;
  msg: string;
  next_announce?: number;
}

/** DHT, PeX and LSD appear in the list as pseudo-trackers named "** [DHT] **" */
export function isRealTracker(tracker: QbTracker): boolean {
  return !/^\*\*/.test(tracker.url);
}

/** How trackers say that a torrent is not theirs, or not any more */
const UNREGISTERED =
  /unregistered|not registered|unknown torrent|torrent (?:is )?not found|infohash not found|not exist|torrent has been (?:deleted|nuked)/i;

/** True when a tracker disowned the torrent and no other one works */
export function isUnregistered(trackers: QbTracker[]): boolean {
  const real = trackers.filter(isRealTracker);
  return (
    !real.some((tracker) => tracker.status === 2) &&
    real.some((tracker) => UNREGISTERED.test(tracker.msg ?? ''))
  );
}

/** Transmission's tr_tracker_state: 1 is "waiting for the next announce" */
const ANNOUNCE_WAITING = 1;

export function toTrackerStats(trackers: QbTracker[]): Record<string, unknown>[] {
  return trackers.filter(isRealTracker).map((tracker, index) => {
    // qBittorrent: 0 disabled, 1 not contacted, 2 working, 3 updating, 4 not
    // working, 5 tracker error, 6 unreachable
    const working = tracker.status === 2;
    const now = Math.trunc(Date.now() / 1000);
    return {
      id: index,
      announce: tracker.url,
      tier: tracker.tier >= 0 ? tracker.tier : 0,
      seederCount: tracker.num_seeds,
      leecherCount: tracker.num_leeches,
      downloadCount: tracker.num_downloaded,
      lastAnnounceResult: tracker.msg || (working ? 'Success' : ''),
      lastAnnounceSucceeded: working,
      hasAnnounced: tracker.status === 2 || tracker.status >= 4,
      lastAnnounceTime: 0,
      announceState: tracker.next_announce ? ANNOUNCE_WAITING : 0,
      // A date, in seconds since 1970; a mere number of seconds would be tiny
      nextAnnounceTime: !tracker.next_announce
        ? 0
        : tracker.next_announce > 1_000_000_000
          ? tracker.next_announce
          : now + tracker.next_announce,
      isBackup: false,
    };
  });
}

/** Transmission's trackerList: one URL per line, tiers apart by a blank line */
export function toTrackerList(trackers: QbTracker[]): string {
  const tiers = new Map<number, string[]>();
  for (const tracker of trackers.filter(isRealTracker)) {
    const tier = tracker.tier >= 0 ? tracker.tier : 0;
    const urls = tiers.get(tier) ?? [];
    urls.push(tracker.url);
    tiers.set(tier, urls);
  }
  return [...tiers.entries()]
    .sort(([a], [b]) => a - b)
    .map(([, urls]) => urls.join('\n'))
    .join('\n\n');
}

export function parseTrackerList(list: string): string[] {
  return list
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
}

/** A file as /api/v2/torrents/files lists it */
export interface QbFile {
  index?: number;
  name: string;
  size: number;
  progress: number;
  /** 0 do not download, 1 normal, 6 high, 7 maximum */
  priority: number;
}

export function toTransmissionFiles(files: QbFile[]): {
  files: { name: string; length: number; bytesCompleted: number }[];
  fileStats: { wanted: boolean; priority: number; bytesCompleted: number }[];
} {
  return {
    files: files.map((file) => ({
      name: file.name,
      length: file.size,
      bytesCompleted: Math.round(file.size * file.progress),
    })),
    fileStats: files.map((file) => ({
      wanted: file.priority > 0,
      // Transmission: -1 low, 0 normal, 1 high. qBittorrent has no "low".
      priority: file.priority >= 6 ? 1 : 0,
      bytesCompleted: Math.round(file.size * file.progress),
    })),
  };
}

/** A peer as /api/v2/sync/torrentPeers lists it */
export interface QbPeer {
  ip: string;
  port: number;
  client: string;
  progress: number;
  dl_speed: number;
  up_speed: number;
  flags: string;
  connection: string;
  country_code?: string;
}

export function toTransmissionPeers(peers: Record<string, QbPeer>): Record<string, unknown>[] {
  return Object.values(peers).map((peer) => ({
    address: peer.ip,
    port: peer.port,
    clientName: peer.client,
    progress: peer.progress,
    rateToClient: peer.dl_speed,
    rateToPeer: peer.up_speed,
    flagStr: peer.flags,
    // qBittorrent's flags: E/e encrypted, P µTP, I incoming
    isEncrypted: /[Ee]/.test(peer.flags),
    isUTP: /P/.test(peer.flags) || /μTP|uTP/i.test(peer.connection),
    isIncoming: /I/.test(peer.flags),
  }));
}

/** Transmission's encryption setting from qBittorrent's 0 prefer, 1 force on, 2 force off */
const ENCRYPTION = ['preferred', 'required', 'tolerated'];

/**
 * qBittorrent's scheduler_days: 0 every day, 1 weekdays, 2 weekends, 3..9
 * Monday..Sunday. Transmission's alt-speed-time-day is a bit mask with
 * Sunday = 1 ... Saturday = 64.
 */
const SCHEDULER_DAY_MASKS = [127, 62, 65, 2, 4, 8, 16, 32, 64, 1];

/** session-get, from /app/preferences and the server state */
/**
 * The download folders qBittorrent knows: one per category. A category with
 * no save path of its own downloads into a folder of its name under the
 * default save path, as qBittorrent does in automatic mode.
 */
export function toServerFolders(
  defaultPath: string,
  categories: Record<string, { name?: string; savePath?: string }>
): { name: string; path: string }[] {
  const base = defaultPath.replace(/[\\/]+$/, '');
  const separator = defaultPath.includes('\\') && !defaultPath.includes('/') ? '\\' : '/';
  const seen = new Set<string>();
  const folders: { name: string; path: string }[] = [];
  for (const [key, category] of Object.entries(categories)) {
    const name = category.name || key;
    const path = category.savePath?.trim() || (base ? `${base}${separator}${name}` : '');
    const normalized = path.replace(/[\\/]+$/, '');
    if (!path || normalized === base || seen.has(normalized)) continue;
    seen.add(normalized);
    folders.push({ name, path });
  }
  return folders.sort((a, b) => a.name.localeCompare(b.name));
}

/** qBittorrent's max_ratio_act, by index: what happens at a share limit */
export const SHARE_LIMIT_ACTIONS = ['stop', 'remove', 'superSeeding', 'removeWithFiles'];

export function toSessionSettings(
  prefs: Record<string, unknown>,
  extra: {
    version: string;
    altSpeedEnabled: boolean;
    freeSpace?: number;
    categories?: Record<string, { name?: string; savePath?: string }>;
  }
): Record<string, unknown> {
  const num = (key: string, fallback = 0) =>
    typeof prefs[key] === 'number' ? (prefs[key] as number) : fallback;
  const bool = (key: string, fallback = false) =>
    typeof prefs[key] === 'boolean' ? (prefs[key] as boolean) : fallback;
  const str = (key: string) => (typeof prefs[key] === 'string' ? (prefs[key] as string) : '');
  const dl = num('dl_limit');
  const up = num('up_limit');
  return {
    // Feature level 18 is Transmission 4.1: labels, tracker lists and
    // sequential download, which qBittorrent all has
    'rpc-version': 18,
    'rpc-version-semver': '6.0.0',
    version: extra.version,
    'download-dir': str('save_path'),
    // Not Transmission's: read by SettingsService as serverFolders
    // Every category with its own path, empty when it has none: the folders
    // below leave out the ones that share a path
    'qbt-categories': Object.entries(extra.categories ?? {})
      .map(([key, category]) => ({
        name: category.name || key,
        savePath: category.savePath ?? '',
      }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    'qbt-folders': toServerFolders(str('save_path'), extra.categories ?? {}),
    'download-dir-free-space': extra.freeSpace,
    'speed-limit-down': dl > 0 ? Math.round(dl / SPEED_UNIT) : 0,
    'speed-limit-down-enabled': dl > 0,
    'speed-limit-up': up > 0 ? Math.round(up / SPEED_UNIT) : 0,
    'speed-limit-up-enabled': up > 0,
    'alt-speed-enabled': extra.altSpeedEnabled,
    'alt-speed-down': Math.round(num('alt_dl_limit') / SPEED_UNIT),
    'alt-speed-up': Math.round(num('alt_up_limit') / SPEED_UNIT),
    'alt-speed-time-enabled': bool('scheduler_enabled'),
    'alt-speed-time-begin': num('schedule_from_hour') * 60 + num('schedule_from_min'),
    'alt-speed-time-end': num('schedule_to_hour') * 60 + num('schedule_to_min'),
    'alt-speed-time-day': SCHEDULER_DAY_MASKS[num('scheduler_days')] ?? 127,
    seedRatioLimit: num('max_ratio', 2),
    seedRatioLimited: bool('max_ratio_enabled'),
    'idle-seeding-limit': num('max_inactive_seeding_time', 30),
    'idle-seeding-limit-enabled': bool('max_inactive_seeding_time_enabled'),
    'peer-limit-global': num('max_connec', 200),
    'peer-limit-per-torrent': num('max_connec_per_torrent', 50),
    'peer-port': num('listen_port', 6881),
    'peer-port-random-on-start': bool('random_port'),
    'port-forwarding-enabled': bool('upnp'),
    encryption: ENCRYPTION[num('encryption')] ?? 'preferred',
    'dht-enabled': bool('dht', true),
    'pex-enabled': bool('pex', true),
    'lpd-enabled': bool('lsd', true),
    // 0 TCP and µTP, 1 TCP only, 2 µTP only
    'utp-enabled': num('bittorrent_protocol') !== 1,
    'incomplete-dir-enabled': bool('temp_path_enabled'),
    'incomplete-dir': str('temp_path'),
    'rename-partial-files': bool('incomplete_files_ext'),
    'download-queue-enabled': bool('queueing_enabled'),
    'download-queue-size': num('max_active_downloads', 3),
    'seed-queue-enabled': bool('queueing_enabled'),
    'seed-queue-size': num('max_active_uploads', 3),
    'queue-stalled-enabled': bool('dont_count_slow_torrents'),
    'queue-stalled-minutes': Math.round(num('slow_torrent_inactive_timer', 60) / 60),
    'start-added-torrents': !(bool('add_stopped_enabled') || bool('start_paused_enabled')),
    'trash-original-torrent-files': num('auto_delete_mode', 0) > 0,
    'blocklist-enabled': bool('ip_filter_enabled'),
    'blocklist-url': str('ip_filter_path'),
    'blocklist-size': 0,
    'script-torrent-done-enabled': bool('autorun_enabled'),
    'script-torrent-done-filename': str('autorun_program'),
    'script-torrent-added-enabled': bool('autorun_on_torrent_added_enabled'),
    'script-torrent-added-filename': str('autorun_on_torrent_added_program'),
    'default-trackers': bool('add_trackers_enabled') ? str('add_trackers') : '',
    'qbt-seeding-time-limit': num('max_seeding_time', 1440),
    'qbt-seeding-time-limit-enabled': bool('max_seeding_time_enabled'),
    'qbt-share-limit-action': SHARE_LIMIT_ACTIONS[num('max_ratio_act')] ?? 'stop',
    'qbt-auto-tmm': bool('auto_tmm_enabled'),
    'qbt-content-layout': str('torrent_content_layout') || 'Original',
    'qbt-add-to-top-of-queue': bool('add_to_top_of_queue'),
    'qbt-max-active-torrents': num('max_active_torrents', 5),
    units: {
      'speed-units': ['KiB/s', 'MiB/s', 'GiB/s', 'TiB/s'],
      'speed-bytes': SPEED_UNIT,
      'size-units': ['kB', 'MB', 'GB', 'TB'],
      'size-bytes': 1000,
      'memory-units': ['KiB', 'MiB', 'GiB', 'TiB'],
      'memory-bytes': 1024,
    },
  };
}

/**
 * session-set, as qBittorrent preferences. Keys with no equivalent are left
 * out; `altSpeedEnabled` is not a preference in qBittorrent but a toggle.
 */
export function toPreferences(args: Record<string, unknown>): {
  prefs: Record<string, unknown>;
  altSpeedEnabled?: boolean;
} {
  const prefs: Record<string, unknown> = {};
  const has = (key: string) => key in args;
  const n = (key: string) => Number(args[key]);
  const b = (key: string) => Boolean(args[key]);

  // The global share limits, too, are the transport's: value and switch go
  // together (see sessionSet).
  // speed-limit-down/up and their switches are handled by the transport:
  // qBittorrent has no switch, only a value where 0 means unlimited, so the
  // value of a switched-off limit has to be remembered on this side
  if (has('alt-speed-down')) prefs.alt_dl_limit = n('alt-speed-down') * SPEED_UNIT;
  if (has('alt-speed-up')) prefs.alt_up_limit = n('alt-speed-up') * SPEED_UNIT;
  if (has('alt-speed-time-enabled')) prefs.scheduler_enabled = b('alt-speed-time-enabled');
  if (has('alt-speed-time-begin')) {
    prefs.schedule_from_hour = Math.floor(n('alt-speed-time-begin') / 60);
    prefs.schedule_from_min = n('alt-speed-time-begin') % 60;
  }
  if (has('alt-speed-time-end')) {
    prefs.schedule_to_hour = Math.floor(n('alt-speed-time-end') / 60);
    prefs.schedule_to_min = n('alt-speed-time-end') % 60;
  }
  if (has('alt-speed-time-day')) {
    const index = SCHEDULER_DAY_MASKS.indexOf(n('alt-speed-time-day'));
    if (index !== -1) prefs.scheduler_days = index;
  }
  if (has('peer-limit-global')) prefs.max_connec = n('peer-limit-global');
  if (has('peer-limit-per-torrent')) prefs.max_connec_per_torrent = n('peer-limit-per-torrent');
  if (has('peer-port')) prefs.listen_port = n('peer-port');
  if (has('peer-port-random-on-start')) prefs.random_port = b('peer-port-random-on-start');
  if (has('port-forwarding-enabled')) prefs.upnp = b('port-forwarding-enabled');
  if (has('encryption')) {
    const index = ENCRYPTION.indexOf(String(args.encryption));
    if (index !== -1) prefs.encryption = index;
  }
  if (has('dht-enabled')) prefs.dht = b('dht-enabled');
  if (has('pex-enabled')) prefs.pex = b('pex-enabled');
  if (has('lpd-enabled')) prefs.lsd = b('lpd-enabled');
  if (has('utp-enabled')) prefs.bittorrent_protocol = b('utp-enabled') ? 0 : 1;
  if (has('incomplete-dir-enabled')) prefs.temp_path_enabled = b('incomplete-dir-enabled');
  if (has('incomplete-dir')) prefs.temp_path = String(args['incomplete-dir']);
  if (has('rename-partial-files')) prefs.incomplete_files_ext = b('rename-partial-files');
  if (has('download-queue-enabled')) prefs.queueing_enabled = b('download-queue-enabled');
  if (has('seed-queue-enabled')) prefs.queueing_enabled = b('seed-queue-enabled');
  if (has('download-queue-size')) prefs.max_active_downloads = n('download-queue-size');
  if (has('seed-queue-size')) prefs.max_active_uploads = n('seed-queue-size');
  if (has('queue-stalled-enabled')) prefs.dont_count_slow_torrents = b('queue-stalled-enabled');
  if (has('queue-stalled-minutes'))
    prefs.slow_torrent_inactive_timer = n('queue-stalled-minutes') * 60;
  if (has('start-added-torrents')) {
    prefs.add_stopped_enabled = !b('start-added-torrents');
    // Its name before 5.0; each version passes over the other's
    prefs.start_paused_enabled = !b('start-added-torrents');
  }
  if (has('trash-original-torrent-files'))
    prefs.auto_delete_mode = b('trash-original-torrent-files') ? 1 : 0;
  if (has('blocklist-enabled')) prefs.ip_filter_enabled = b('blocklist-enabled');
  if (has('blocklist-url')) prefs.ip_filter_path = String(args['blocklist-url']);
  if (has('script-torrent-done-enabled')) prefs.autorun_enabled = b('script-torrent-done-enabled');
  if (has('script-torrent-done-filename'))
    prefs.autorun_program = String(args['script-torrent-done-filename']);
  if (has('script-torrent-added-enabled'))
    prefs.autorun_on_torrent_added_enabled = b('script-torrent-added-enabled');
  if (has('script-torrent-added-filename'))
    prefs.autorun_on_torrent_added_program = String(args['script-torrent-added-filename']);
  if (has('download-dir')) prefs.save_path = String(args['download-dir']);
  if (has('default-trackers')) {
    const list = Array.isArray(args['default-trackers'])
      ? (args['default-trackers'] as string[]).join('\n')
      : String(args['default-trackers']);
    prefs.add_trackers = list;
    prefs.add_trackers_enabled = list.trim() !== '';
  }
  if (has('qbt-share-limit-action')) {
    const index = SHARE_LIMIT_ACTIONS.indexOf(String(args['qbt-share-limit-action']));
    if (index !== -1) prefs.max_ratio_act = index;
  }
  if (has('qbt-auto-tmm')) prefs.auto_tmm_enabled = b('qbt-auto-tmm');
  if (has('qbt-content-layout')) {
    const layout = String(args['qbt-content-layout']);
    if (['Original', 'Subfolder', 'NoSubfolder'].includes(layout)) {
      prefs.torrent_content_layout = layout;
    }
  }
  if (has('qbt-add-to-top-of-queue')) prefs.add_to_top_of_queue = b('qbt-add-to-top-of-queue');
  if (has('qbt-max-active-torrents')) prefs.max_active_torrents = n('qbt-max-active-torrents');
  for (const key of Object.keys(prefs)) if (prefs[key] === undefined) delete prefs[key];
  return {
    prefs,
    altSpeedEnabled: has('alt-speed-enabled') ? b('alt-speed-enabled') : undefined,
  };
}
