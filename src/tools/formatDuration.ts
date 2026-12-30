import { timeUnits } from './getEta';

/**
 * A length of time in its two largest units ("12d 4h", "3h 20m"), with no
 * upper bound: unlike an ETA, a torrent's time active or seeding time can run
 * for months, and showing that as "∞" would be wrong.
 */
export default function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '';
  const [, d, h, m, s] = timeUnits();
  const total = Math.floor(seconds);
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (days > 0) return `${days}${d} ${hours}${h}`;
  if (hours > 0) return `${hours}${h} ${minutes}${m}`;
  if (minutes > 0) return `${minutes}${m} ${secs}${s}`;
  return `${secs}${s}`;
}
