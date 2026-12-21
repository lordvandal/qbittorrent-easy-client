/** qBittorrent serves its Web UI and its API (under /api/v2) from the root */
export const DEFAULT_RPC_PATH = '';

/**
 * The base path behind the path of a page: what is left once the page and any
 * API path are taken off. Empty unless qBittorrent sits behind a reverse
 * proxy, in a subfolder.
 */
export default function rpcPaths(path: string): string[] {
  let base = path.split(/[?#]/)[0].replace(/\/index\.html$/, '');
  base = base.replace(/\/api(\/v2)?(\/.*)?$/, '');
  while (base.endsWith('/')) base = base.slice(0, -1);
  return [base];
}

/** 'https://nas:9091/web/' -> 'https://nas:9091' and '/web/', scheme or not */
export function splitPath(address: string): [origin: string, path: string] {
  const scheme = /^[a-z][a-z0-9+.-]*:\/\//i.exec(address)?.[0] ?? '';
  const start = address.slice(scheme.length).search(/[/?#]/);
  if (start === -1) return [address, ''];
  return [address.slice(0, scheme.length + start), address.slice(scheme.length + start)];
}
