import { filesize } from 'filesize';
import { getMessageList } from './i18n';

const UNITS = ['B', 'kB', 'MB', 'GB', 'TB', 'PB', 'EB'];
/** The IEC names are the same in every language */
const BINARY_UNITS = ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB', 'EiB'];

/**
 * KiB/MiB/GiB (powers of 1024, as qBittorrent shows them) or kB/MB/GB (powers
 * of 1000). Set from the configuration of the page or the background
 * (ConfigStore), so every formatter follows the same choice.
 */
let binary = !(globalThis as { __decimalUnits?: boolean }).__decimalUnits;
export const setBinaryUnits = (value: boolean): void => {
  // The test suite pins kB/MB/GB (see src/test/setup.ts); a store created in
  // a test must not switch it back
  if ((globalThis as { __decimalUnits?: boolean }).__decimalUnits) return;
  binary = value;
};

const sizeList = () => (binary ? BINARY_UNITS : getMessageList('sizeList', UNITS));
const sizePsList = () =>
  binary
    ? BINARY_UNITS.map((unit) => `${unit}/s`)
    : getMessageList(
        'sizePsList',
        UNITS.map((unit) => `${unit}/s`)
      );

/**
 * The unit of speed limits. qBittorrent keeps its limits in KiB/s, whichever
 * way the rest is shown, so a field labelled with it says what is stored.
 */
export const kilobytesPerSecond = (): string => 'KiB/s';
export const megabytesPerSecond = (): string => 'MiB/s';

export const formatBytes = (bytes: number): string => {
  return filesize(bytes, {
    base: binary ? 2 : 10,
    fullform: true,
    fullforms: sizeList(),
  }) as string;
};

export const formatSpeed = (bytes: number): string => {
  return filesize(bytes, {
    base: binary ? 2 : 10,
    fullform: true,
    fullforms: sizePsList(),
  }) as string;
};

export function speedToStr(speed: number): string {
  if (!Number.isFinite(speed)) {
    return '';
  }
  return formatSpeed(speed);
}
