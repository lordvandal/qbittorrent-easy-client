import { describe, expect, it } from 'vitest';
import { GIB, diskSpaceLevel } from '../diskSpace';

const LIMITS = { diskLowGib: 5, diskCriticalGib: 1 };

describe('diskSpaceLevel', () => {
  it.each([
    [5, undefined],
    [4.9, 'low'],
    [1, 'low'],
    [0.9, 'critical'],
    [0, 'critical'],
  ])('%d GiB left is %s', (available, level) => {
    expect(diskSpaceLevel(available * GIB, LIMITS)).toBe(level);
  });

  it('never reaches a level set to 0, even on a full disk', () => {
    expect(diskSpaceLevel(0, { ...LIMITS, diskCriticalGib: 0 })).toBe('low');
    expect(diskSpaceLevel(0, { diskLowGib: 0, diskCriticalGib: 0 })).toBeUndefined();
  });
});
