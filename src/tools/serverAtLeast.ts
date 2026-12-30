/** Whether the server ("qBittorrent v5.3.2") is of this version or a later one */
export default function serverAtLeast(
  version: string | undefined,
  major: number,
  minor: number
): boolean {
  const found = /v?(\d+)\.(\d+)/.exec(version ?? '');
  if (!found) return false;
  const [own, ownMinor] = [Number(found[1]), Number(found[2])];
  return own > major || (own === major && ownMinor >= minor);
}
