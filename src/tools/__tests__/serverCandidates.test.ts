import { describe, expect, it } from 'vitest';
import serverCandidates from '../serverCandidates';
import { buildServerUrl } from '../serverUrl';

const urls = (text: string) => serverCandidates(text).map(buildServerUrl);

describe('serverCandidates', () => {
  it.each([
    // What the address bar shows for the Web UI
    ['http://nas.local:8080/', ['http://nas.local:8080', 'https://nas.local:8080']],
    ['https://nas.local:8443/#/settings', ['https://nas.local:8443']],
    // A bare host: the port of qBittorrent, then those of a web server
    [
      'nas.local',
      [
        'https://nas.local:8080',
        'http://nas.local:8080',
        'https://nas.local:443',
        'http://nas.local:80',
      ],
    ],
    // A URL without a port is behind a web server first
    ['https://box.example/', ['https://box.example:443', 'https://box.example:8080']],
    [' 192.168.1.10:8080 ', ['https://192.168.1.10:8080', 'http://192.168.1.10:8080']],
    ['https://[::1]:8080', ['https://[::1]:8080']],
    // A subfolder behind a reverse proxy
    ['https://nas:1/qbt/', ['https://nas:1/qbt']],
    ['https://nas:1/qbt/api/v2/app/version', ['https://nas:1/qbt']],
  ])('reads %s', (text, expected) => {
    expect(urls(text)).toEqual(expected);
  });

  it.each(['', '   ', 'my server', 'http://', 'user:secret@nas.local'])(
    'has nothing to try for %j',
    (text) => {
      expect(serverCandidates(text)).toEqual([]);
    }
  );

  it('never drops the encryption that was typed', () => {
    for (const text of ['https://nas', 'https://nas:8080', 'HTTPS://nas/qbt']) {
      expect(serverCandidates(text).every(({ ssl }) => ssl)).toBe(true);
    }
  });
});
