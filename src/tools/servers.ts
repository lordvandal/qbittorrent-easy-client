import type { SavedServer, ServerProfile } from '../types/servers';

/**
 * What belongs to one server: how to reach it, and what only makes sense
 * there. Its folders are paths on its disk, and a seeding time rule stops
 * torrents: one made for another server must not come into force here.
 */
export const SERVER_KEYS = [
  'hostname',
  'ssl',
  'port',
  'pathname',
  'webPathname',
  'authenticationRequired',
  'login',
  'password',
  'folders',
  'addRules',
  'seedTimeLimits',
  'views',
] as const satisfies readonly (keyof ServerProfile)[];

export const NEW_SERVER: ServerProfile = {
  hostname: '',
  ssl: true,
  port: 8080,
  pathname: '',
  webPathname: '',
  authenticationRequired: true,
  login: '',
  password: '',
  folders: [],
  addRules: [],
  seedTimeLimits: [],
  views: [],
};

/** The part of the settings that is the server's, copied out of them */
export function profileOf(config: ServerProfile): ServerProfile {
  return Object.fromEntries(
    SERVER_KEYS.map((key) => [key, JSON.parse(JSON.stringify(config[key]))])
  ) as unknown as ServerProfile;
}

export interface ServersState {
  servers: SavedServer[];
  serverId: string;
}

type Config = ServerProfile & { servers: readonly SavedServer[]; serverId: string };

const plain = ({ id, name, profile }: SavedServer): SavedServer => ({ id, name, profile });

/** The list with the server at work written back into it, as it is now */
export function savedServers(config: Config): SavedServer[] {
  if (!config.servers.length) {
    return [{ id: '1', name: config.hostname, profile: profileOf(config) }];
  }
  return config.servers.map((server) =>
    server.id === config.serverId ? { ...plain(server), profile: profileOf(config) } : plain(server)
  );
}

const nextId = (servers: SavedServer[]): string =>
  String(Math.max(0, ...servers.map(({ id }) => Number(id) || 0)) + 1);

/** The filters of one server name categories and trackers of its own */
const NO_FILTERS = { selectedLabel: { label: 'ALL', custom: true }, extraFilters: [] };

/** What to store to put a server to work; null when there is no such server */
export function switchTo(config: Config, id: string): (ServersState & ServerProfile) | null {
  const servers = savedServers(config);
  const target = servers.find((server) => server.id === id);
  if (!target) return null;
  return { ...NEW_SERVER, ...target.profile, ...NO_FILTERS, servers, serverId: id };
}

/** A server to be set up, put to work at once: its address comes next */
export function withNewServer(config: Config, name: string): ServersState & ServerProfile {
  const servers = savedServers(config);
  const id = nextId(servers);
  return {
    ...NEW_SERVER,
    ...NO_FILTERS,
    servers: [...servers, { id, name, profile: NEW_SERVER }],
    serverId: id,
  };
}

/** Without a server; the one at work stays until another is chosen */
export function withoutServer(config: Config, id: string): Partial<ServersState> {
  if (id === config.serverId) return {};
  const servers = savedServers(config).filter((server) => server.id !== id);
  // Alone again, it needs no list
  return servers.length > 1 ? { servers } : { servers: [], serverId: '' };
}
