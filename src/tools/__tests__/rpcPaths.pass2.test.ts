import { describe, it, expect } from 'vitest';
import rpcPaths, { DEFAULT_RPC_PATH } from '../rpcPaths';

describe('rpcPaths', () => {
  it.each([
    ['', [DEFAULT_RPC_PATH]],
    ['/', [DEFAULT_RPC_PATH]],
    ['//', [DEFAULT_RPC_PATH]],
    ['/index.html', [DEFAULT_RPC_PATH]],
    // What qBittorrent's Web UI shows in the address bar
    ['/#/settings/webui', [DEFAULT_RPC_PATH]],
    ['/?a=1#b', [DEFAULT_RPC_PATH]],
    // An API address pasted whole
    ['/api/v2/app/version', [DEFAULT_RPC_PATH]],
    ['/api/v2', [DEFAULT_RPC_PATH]],
    // Behind a reverse proxy, in a subfolder
    ['/qbt/', ['/qbt']],
    ['/qbt', ['/qbt']],
    ['/proxy/qbt/index.html', ['/proxy/qbt']],
    ['/proxy/qbt/api/v2/torrents/info', ['/proxy/qbt']],
  ])('%j leads to %j', (path, expected) => {
    expect(rpcPaths(path)).toEqual(expected);
  });
});
