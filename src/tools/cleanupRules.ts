export interface CleanupRules {
  /** Its tracker does not know it any more */
  unregistered: boolean;
  /** At least; null leaves it out */
  ratio: number | null;
  /** Completed at least so many days ago; null leaves it out */
  days: number | null;
}

interface Candidate {
  trackerIssue?: string;
  /** In thousandths, as the list keeps it */
  shared: number;
  uploaded: number;
  completedTime: number;
}

/** Transmission's word for a ratio without end: sent with nothing downloaded */
const INFINITE = -2;
const DAY = 86400;

export const daysSince = (time: number, now: number): number =>
  time > 0 ? Math.floor((now - time) / DAY) : -1;

/** Any one of the rules is enough: each finds its own kind of leftovers */
export default function isLeftover(torrent: Candidate, rules: CleanupRules, now: number): boolean {
  const { unregistered, ratio, days } = rules;
  if (unregistered && torrent.trackerIssue === 'unregistered') return true;
  if (ratio !== null) {
    const own =
      torrent.shared === INFINITE && torrent.uploaded > 0 ? Infinity : torrent.shared / 1000;
    if (own >= ratio) return true;
  }
  return (
    days !== null && torrent.completedTime > 0 && daysSince(torrent.completedTime, now) >= days
  );
}
