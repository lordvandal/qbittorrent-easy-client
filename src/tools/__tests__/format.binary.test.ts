import { afterEach, describe, expect, it } from 'vitest';
import { formatBytes, formatSpeed, kilobytesPerSecond, setBinaryUnits } from '../format';

const flags = globalThis as { __decimalUnits?: boolean };

afterEach(() => {
  setBinaryUnits(false);
  flags.__decimalUnits = true;
});

describe('format — binary units', () => {
  it('shows sizes and speeds in KiB, MiB, GiB', () => {
    flags.__decimalUnits = false;
    setBinaryUnits(true);
    expect(formatBytes(1024)).toBe('1 KiB');
    expect(formatBytes(1073741824)).toBe('1 GiB');
    expect(formatSpeed(1048576)).toBe('1 MiB/s');
  });

  it('labels speed limits in KiB/s either way, as qBittorrent keeps them', () => {
    flags.__decimalUnits = false;
    setBinaryUnits(false);
    expect(kilobytesPerSecond()).toBe('KiB/s');
  });
});
