import type { AddRule } from '../../../types/addRule';
import type { SeedTimeRule } from '../../../types/seedTimeLimit';

export interface FolderValue {
  name: string;
  path: string;
}

/** A bandwidth group as the page edits it: an empty speed means no limit */
export interface GroupValue {
  name: string;
  down: string;
  up: string;
  honorsSessionLimits: boolean;
}

/** Settings of the extension, kept in its own storage */
export interface ConfigValues {
  hostname: string;
  port: number;
  ssl: boolean;
  pathname: string;
  webPathname: string;
  authenticationRequired: boolean;
  login: string;
  password: string;
  theme: string;
  layout: string;
  showSpeedGraph: boolean;
  showFreeSpace: boolean;
  hideSeedingTorrents: boolean;
  hideFinishedTorrents: boolean;
  uiUpdateInterval: number;
  showDownloadCompleteNotifications: boolean;
  diskSpaceNotification: boolean;
  diskLowPercent: number;
  diskCriticalPercent: number;
  backgroundUpdateInterval: number;
  showActiveCountBadge: boolean;
  badgeCount: string;
  magnetClick: string;
  sizeUnits: string;
  badgeColor: string;
  folders: FolderValue[];
  treeViewContextMenu: boolean;
  putDefaultPathInContextMenu: boolean;
  selectDownloadCategoryAfterPutTorrentFromContextMenu: boolean;
  seedTimeLimits: SeedTimeRule[];
  addRules: AddRule[];
}

/** Settings of the Transmission daemon */
export interface DaemonValues {
  downloadSpeedLimit: number;
  downloadSpeedLimitEnabled: boolean;
  uploadSpeedLimit: number;
  uploadSpeedLimitEnabled: boolean;
  altDownloadSpeedLimit: number;
  altUploadSpeedLimit: number;
  altSpeedEnabled: boolean;
  startAddedTorrents: boolean;
  sequentialDownloadDefault: boolean;
  trashOriginalTorrentFiles: boolean;
  incompleteDir: string;
  incompleteDirEnabled: boolean;
  renamePartialFiles: boolean;
  downloadQueueSize: number;
  downloadQueueEnabled: boolean;
  seedQueueSize: number;
  seedQueueEnabled: boolean;
  queueStalledMinutes: number;
  queueStalledEnabled: boolean;
  defaultTrackers: string;
  seedRatioLimit: number;
  seedRatioLimited: boolean;
  idleSeedingLimit: number;
  idleSeedingLimitEnabled: boolean;
  peerPort: number;
  peerPortRandomOnStart: boolean;
  portForwardingEnabled: boolean;
  utpEnabled: boolean;
  preferredTransports: string;
  peerLimitGlobal: number;
  peerLimitPerTorrent: number;
  encryption: string;
  dhtEnabled: boolean;
  pexEnabled: boolean;
  lpdEnabled: boolean;
  blocklistUrl: string;
  blocklistEnabled: boolean;
  altSpeedTimeBegin: number;
  altSpeedTimeEnd: number;
  altSpeedTimeDay: number;
  altSpeedTimeEnabled: boolean;
  scriptTorrentAddedFilename: string;
  scriptTorrentAddedEnabled: boolean;
  scriptTorrentDoneFilename: string;
  scriptTorrentDoneEnabled: boolean;
  scriptTorrentDoneSeedingFilename: string;
  scriptTorrentDoneSeedingEnabled: boolean;
  seedingTimeLimit: number;
  seedingTimeLimitEnabled: boolean;
  shareLimitAction: string;
  autoTmmDefault: boolean;
  contentLayoutDefault: string;
  addToTopOfQueue: boolean;
  maxActiveTorrents: number;
}

export interface SettingValues extends ConfigValues, DaemonValues {
  groups: GroupValue[];
}

export type ConfigKey = keyof ConfigValues;
export type DaemonKey = keyof DaemonValues;
export type SettingKey = keyof SettingValues;

/** Keys whose value has the given type, so a switch only accepts a boolean */
export type KeysOf<T> = {
  [K in SettingKey]: SettingValues[K] extends T ? K : never;
}[SettingKey];

/** A change to one of these points the extension at another server */
export const CONNECTION_KEYS: ReadonlySet<SettingKey> = new Set<SettingKey>([
  'hostname',
  'port',
  'ssl',
  'pathname',
  'authenticationRequired',
  'login',
  'password',
]);

/**
 * The daemon settings, in the order they are sent. A value goes before the
 * switch that puts it to use, so the daemon never runs on the old one.
 */
export const DAEMON_KEYS: readonly DaemonKey[] = [
  // qBittorrent has one queue switch (the downloads' one stands for it) and
  // no program to run when seeding ends: those two are not offered
  'downloadSpeedLimit',
  'downloadSpeedLimitEnabled',
  'uploadSpeedLimit',
  'uploadSpeedLimitEnabled',
  'altDownloadSpeedLimit',
  'altUploadSpeedLimit',
  'altSpeedEnabled',
  'startAddedTorrents',
  'sequentialDownloadDefault',
  'trashOriginalTorrentFiles',
  'incompleteDir',
  'incompleteDirEnabled',
  'renamePartialFiles',
  'downloadQueueSize',
  'downloadQueueEnabled',
  'seedQueueSize',
  'queueStalledMinutes',
  'queueStalledEnabled',
  'defaultTrackers',
  'seedRatioLimit',
  'seedRatioLimited',
  'idleSeedingLimit',
  'idleSeedingLimitEnabled',
  'peerPort',
  'peerPortRandomOnStart',
  'portForwardingEnabled',
  'utpEnabled',
  'preferredTransports',
  'peerLimitGlobal',
  'peerLimitPerTorrent',
  'encryption',
  'dhtEnabled',
  'pexEnabled',
  'lpdEnabled',
  'blocklistUrl',
  'blocklistEnabled',
  'altSpeedTimeBegin',
  'altSpeedTimeEnd',
  'altSpeedTimeDay',
  'altSpeedTimeEnabled',
  'scriptTorrentAddedFilename',
  'scriptTorrentAddedEnabled',
  'scriptTorrentDoneFilename',
  'scriptTorrentDoneEnabled',
  'seedingTimeLimit',
  'seedingTimeLimitEnabled',
  'shareLimitAction',
  'autoTmmDefault',
  'contentLayoutDefault',
  'addToTopOfQueue',
  'maxActiveTorrents',
];

const DAEMON_KEY_SET: ReadonlySet<SettingKey> = new Set<SettingKey>(DAEMON_KEYS);

export const isDaemonKey = (key: SettingKey): key is DaemonKey => DAEMON_KEY_SET.has(key);

export interface NumberSpec {
  /** Bounds and step in the unit shown, not the one stored */
  min: number;
  max: number;
  step: number;
  integer: boolean;
  /** How much one shown unit is worth in storage: 1000 for seconds kept as ms */
  scale: number;
  /** The field is only on screen, and only checked, while this is on */
  gate?: KeysOf<boolean>;
}

const whole = (max: number, step = 1, gate?: KeysOf<boolean>): NumberSpec => ({
  min: 1,
  max,
  step,
  integer: true,
  scale: 1,
  gate,
});

const YEAR_IN_MINUTES = 365 * 24 * 60;

/** In KiB/s, as qBittorrent keeps them: up to 1 TiB/s */
const SPEED_MAX = 1073741824;

export const NUMBERS = {
  downloadSpeedLimit: whole(SPEED_MAX, 100, 'downloadSpeedLimitEnabled'),
  uploadSpeedLimit: whole(SPEED_MAX, 100, 'uploadSpeedLimitEnabled'),
  // 0 is a real value here: no limit while the alternative limits are on
  altDownloadSpeedLimit: { min: 0, max: SPEED_MAX, step: 100, integer: true, scale: 1 },
  altUploadSpeedLimit: { min: 0, max: SPEED_MAX, step: 100, integer: true, scale: 1 },
  port: whole(65535),
  peerPort: whole(65535),
  peerLimitGlobal: whole(65535, 10),
  peerLimitPerTorrent: whole(65535, 10),
  downloadQueueSize: whole(9999, 1, 'downloadQueueEnabled'),
  // qBittorrent has one queue switch for all three: the downloads' one
  seedQueueSize: whole(9999, 1, 'downloadQueueEnabled'),
  maxActiveTorrents: whole(9999, 1, 'downloadQueueEnabled'),
  seedingTimeLimit: whole(YEAR_IN_MINUTES, 5, 'seedingTimeLimitEnabled'),
  queueStalledMinutes: whole(YEAR_IN_MINUTES, 5, 'queueStalledEnabled'),
  idleSeedingLimit: whole(YEAR_IN_MINUTES, 5, 'idleSeedingLimitEnabled'),
  // 0 is a real value here: stop seeding at once
  seedRatioLimit: {
    min: 0,
    max: 9999,
    step: 0.1,
    integer: false,
    scale: 1,
    gate: 'seedRatioLimited',
  },
  // In percent of the disk; 0 turns the level off
  diskLowPercent: { min: 0, max: 99, step: 1, integer: false, scale: 1 },
  diskCriticalPercent: { min: 0, max: 99, step: 1, integer: false, scale: 1 },
  // Stored in milliseconds, shown in seconds
  uiUpdateInterval: { min: 0.1, max: 3600, step: 0.5, integer: false, scale: 1000 },
  // Stored in milliseconds, shown in minutes: MV3 alarms cannot run more often
  backgroundUpdateInterval: { min: 1, max: 1440, step: 1, integer: true, scale: 60000 },
} satisfies Partial<Record<SettingKey, NumberSpec>>;

export type NumberKey = keyof typeof NUMBERS;

export const numberSpec = (key: SettingKey): NumberSpec | undefined =>
  (NUMBERS as Partial<Record<SettingKey, NumberSpec>>)[key];
