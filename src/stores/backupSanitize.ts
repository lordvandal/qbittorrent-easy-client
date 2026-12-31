import ConfigStore, { configKeys } from './ConfigStore';
import { destroy, getSnapshot } from 'mobx-state-tree';
import { isSeedTimeRule } from '../tools/seedTimeRules';
import { isAddRule } from '../tools/addRules';
import { parseTrackerHost } from '../tools/seedTimeRules';
import { NEW_SERVER, SERVER_KEYS } from '../tools/servers';
import type { SavedServer, SavedView } from '../types/servers';
import { numberSpec, type SettingKey } from '../pages/Options/settings/settingKeys';

/**
 * Transient/local-only keys that never belong in a backup blob.
 * Everything the background writes for its own bookkeeping starts with '_',
 * and the prefix is matched too so renaming one of these can't silently leak
 * it into every backup (which happened when _notifiedIds became _notifiedState:
 * that record holds every torrent hash on the server and blew the sync quota).
 */
export const BACKUP_EXCLUDE_KEYS = ['_notifiedIds', '_activeIds', '_notifiedState'];

const isTransientKey = (key: string) => key.startsWith('_');

/**
 * Keys whose change repoints the extension at another server or changes where
 * credentials are sent. webPathname decides the path the Basic-auth header is
 * injected on, so a backup widening it must be confirmed like a host change.
 */
export const CONNECTION_KEYS = [
  'hostname',
  'port',
  'ssl',
  'pathname',
  'webPathname',
  'login',
  'authenticationRequired',
] as const;

// Note: the 'backup' key (the cloud copy, sync area only) is deliberately NOT
// allowed — letting it into local storage would nest stale blobs into every
// subsequent backup until the sync quota is exceeded.
const RESTORE_ALLOWED_KEYS = new Set<string>([...configKeys, 'configVersion']);

/**
 * Allowlist-filter a parsed restore blob against the known config keys, so a
 * crafted or corrupted backup can't seed arbitrary storage entries.
 */
// Built lazily from the store's own defaults, so a restored value whose TYPE
// is wrong ("port": "9091" in a hand-edited backup) is dropped and REPORTED —
// storageSet used to accept it, the per-key loader then silently discarded it,
// and the restore still showed a green check.
let defaultTypes: Map<string, string> | null = null;
/** typeof, told apart for arrays, and for null, which typeof calls an object */
const kindOf = (value: unknown): string => {
  if (value === null) return 'null';
  return Array.isArray(value) ? 'array' : typeof value;
};
function getDefaultTypes(): Map<string, string> {
  if (!defaultTypes) {
    defaultTypes = new Map();
    try {
      // Destroyed at once: a live one would keep following the storage, for
      // as long as the page is open
      const instance = ConfigStore.create({});
      const defaults = getSnapshot(instance) as Record<string, unknown>;
      destroy(instance);
      for (const [key, value] of Object.entries(defaults)) {
        defaultTypes.set(key, kindOf(value));
      }
    } catch {
      // No defaults, no type checking — same behaviour as before
    }
  }
  return defaultTypes;
}

export function sanitizeRestoreConfig(config: Record<string, unknown>): {
  config: Record<string, unknown>;
  droppedKeys: string[];
} {
  const result: Record<string, unknown> = {};
  const droppedKeys: string[] = [];
  const types = getDefaultTypes();
  for (const [key, value] of Object.entries(config)) {
    // The prefix rule leads. Behind the allowlist it decided nothing — no '_'
    // key is a config key, so the allowlist rejected it first — and it also
    // subsumes every entry in BACKUP_EXCLUDE_KEYS. Ordering it first keeps the
    // rule live if a '_' key ever becomes a real config key.
    if (isTransientKey(key) || !RESTORE_ALLOWED_KEYS.has(key)) {
      droppedKeys.push(key);
      continue;
    }
    const expected = types.get(key);
    const actual = kindOf(value);
    if (expected !== undefined && actual !== expected) {
      droppedKeys.push(key);
      continue;
    }
    if (key === 'port' && !isPort(value)) {
      droppedKeys.push(key);
      continue;
    }
    result[key] = value;
    if (key === 'seedTimeLimits') result[key] = restoreSeedTimeRules(value as unknown[]);
    if (key === 'addRules') result[key] = (value as unknown[]).filter(isAddRule);
    if (key === 'views') result[key] = (value as unknown[]).filter(isView);
    if (key === 'markSites') result[key] = (value as unknown[]).filter(isSite);
    if (key === 'servers') result[key] = restoreServers(value as unknown[]);
    if (typeof value === 'number') result[key] = withinLimits(key, value);
  }
  return { config: result, droppedKeys };
}

const isSite = (value: unknown): boolean =>
  typeof value === 'string' && parseTrackerHost(value) === value;

function isView(value: unknown): value is SavedView {
  const { name, filters, search, sort } = (value ?? {}) as Partial<
    Record<keyof SavedView, unknown>
  >;
  const { by, direction } = (sort ?? {}) as Record<string, unknown>;
  return (
    typeof name === 'string' &&
    typeof search === 'string' &&
    typeof by === 'string' &&
    typeof direction === 'number' &&
    Array.isArray(filters) &&
    filters.every(
      (filter) => typeof filter?.label === 'string' && typeof filter.custom === 'boolean'
    )
  );
}

const isPort = (value: unknown): boolean =>
  Number.isInteger(value) && (value as number) >= 1 && (value as number) <= 65535;

/**
 * Brought within what the settings page accepts: an interval of 0 would have
 * the popup ask the daemon without a pause
 */
function withinLimits(key: string, value: number): number {
  const spec = numberSpec(key as SettingKey);
  if (!spec) return value;
  const shown = Math.min(spec.max, Math.max(spec.min, value / spec.scale));
  return spec.scale === 1 ? shown : Math.round(shown * spec.scale);
}

/**
 * Seed time rules come back switched off. Each one stops torrents, and a
 * backup may be restored next to another server, or long after it was made:
 * the user turns them on again from the options page, which says first how
 * many torrents that would stop. Malformed entries are dropped.
 */
function restoreSeedTimeRules(rules: unknown[]): unknown[] {
  return rules.filter(isSeedTimeRule).map((rule) => ({ ...rule, enabled: false }));
}

/** Each server's own settings go through the same checks as the ones at work */
function restoreServers(servers: unknown[]): SavedServer[] {
  return servers.flatMap((value) => {
    const server = (value ?? {}) as Partial<Record<keyof SavedServer, unknown>>;
    const { id, name, profile } = server;
    if (typeof id !== 'string' || typeof name !== 'string') return [];
    if (typeof profile !== 'object' || profile === null) return [];
    const own = Object.fromEntries(
      Object.entries(profile).filter(([key]) => (SERVER_KEYS as readonly string[]).includes(key))
    );
    return [{ id, name, profile: { ...NEW_SERVER, ...sanitizeRestoreConfig(own).config } }];
  });
}

const serverHosts = (servers: unknown): string =>
  Array.isArray(servers)
    ? servers.map((server: SavedServer) => server.profile?.hostname ?? '').join(', ')
    : '';

/**
 * List human-readable connection changes ("hostname: a → b") between the
 * restored blob and the current values, so the user can confirm a restore
 * that repoints the extension at another server.
 */
export function getConnectionChanges(
  next: Record<string, unknown>,
  current: Record<string, unknown>
): string[] {
  const changes: string[] = [];
  for (const key of CONNECTION_KEYS) {
    if (next[key] !== undefined && next[key] !== current[key]) {
      changes.push(`${key}: ${String(current[key])} → ${String(next[key])}`);
    }
  }
  if (next.servers !== undefined && serverHosts(next.servers) !== serverHosts(current.servers)) {
    changes.push(`servers: ${serverHosts(current.servers)} → ${serverHosts(next.servers)}`);
  }
  return changes;
}
