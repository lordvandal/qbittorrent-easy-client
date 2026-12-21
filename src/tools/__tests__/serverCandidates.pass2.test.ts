import { describe, it, expect } from 'vitest';
import serverCandidates, { DEFAULT_PORT } from '../serverCandidates';
import { buildServerUrl } from '../serverUrl';

const urls = (text: string) => serverCandidates(text).map(buildServerUrl);

describe('serverCandidates — pass 2', () => {
  it('splits a host, its port and a path typed without a scheme', () => {
    expect(urls('nas.local:8080/qbt/')).toEqual([
      'https://nas.local:8080/qbt',
      'http://nas.local:8080/qbt',
    ]);
  });

  it('brackets an IPv6 literal in every candidate', () => {
    expect(urls('[::1]:8080')).toEqual(['https://[::1]:8080', 'http://[::1]:8080']);
  });

  it('keeps a subfolder as the base path, for a reverse proxy', () => {
    expect(urls('https://box.example/torrents')).toEqual([
      'https://box.example:443/torrents',
      `https://box.example:${DEFAULT_PORT}/torrents`,
    ]);
  });

  it.each(['', '   ', 'user@nas', 'http://', 'nas local'])('has nothing for %j', (text) => {
    expect(serverCandidates(text)).toEqual([]);
  });

  it('drops the credentials of a URL', () => {
    expect(urls('http://me:pw@nas:8080/')).toEqual(['http://nas:8080', 'https://nas:8080']);
  });
});
