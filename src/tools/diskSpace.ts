export type DiskSpaceLevel = 'low' | 'critical';

/**
 * In GiB; 0 turns a level off. Not a share of the disk: qBittorrent tells what
 * is free on it, never how large it is.
 */
export interface DiskSpaceLimits {
  diskLowGib: number;
  diskCriticalGib: number;
}

export const GIB = 1024 ** 3;

/** How short of space a disk is, from the bytes left on it */
export function diskSpaceLevel(
  available: number,
  { diskLowGib, diskCriticalGib }: DiskSpaceLimits
): DiskSpaceLevel | undefined {
  if (available < diskCriticalGib * GIB) return 'critical';
  return available < diskLowGib * GIB ? 'low' : undefined;
}
