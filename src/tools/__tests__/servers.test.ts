import { describe, expect, it } from 'vitest';
import { NEW_SERVER, savedServers, switchTo, withNewServer, withoutServer } from '../servers';

const home = {
  ...NEW_SERVER,
  hostname: 'home.lan',
  password: 'one',
  folders: [{ name: '', path: '/films' }],
  seedTimeLimits: [{ tracker: 'a.org', hours: 1, enabled: true }],
};
const single = { ...home, servers: [], serverId: '' };

describe('several servers', () => {
  it('names the first after its host once there is a second', () => {
    const next = withNewServer(single, 'Office');
    expect(next.servers.map(({ id, name }) => [id, name])).toEqual([
      ['1', 'home.lan'],
      ['2', 'Office'],
    ]);
    expect(next.serverId).toBe('2');
    expect(next.hostname).toBe('');
    // A rule that stops torrents stays with the server it was made for
    expect(next.seedTimeLimits).toEqual([]);
    expect(next.servers[0].profile).toMatchObject({ hostname: 'home.lan', password: 'one' });
  });

  it('keeps what changed since, when another one takes over', () => {
    const two = { ...withNewServer(single, 'Office'), hostname: 'office.lan', password: 'two' };
    const back = switchTo(two, '1');
    expect(back).toMatchObject({ ...home, serverId: '1' });
    expect(back?.servers[1].profile).toMatchObject({ hostname: 'office.lan', password: 'two' });
    expect(switchTo(two, '9')).toBeNull();
  });

  it('removes any but the one in use', () => {
    const two = withNewServer(single, 'Office');
    expect(withoutServer(two, '2')).toEqual({});
    // Alone again, it needs no list
    expect(withoutServer(two, '1')).toEqual({ servers: [], serverId: '' });
    expect(savedServers(two)).toHaveLength(2);
  });
});
