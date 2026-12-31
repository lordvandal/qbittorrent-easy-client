export interface TrackerTotal {
  host: string;
  torrents: number;
  /** Of them, those it has a problem with */
  problems: number;
  size: number;
  uploaded: number;
  downloaded: number;
}

interface Counted {
  trackerHosts: readonly string[];
  trackerIssue?: string;
  size: number;
  uploaded: number;
  downloaded: number;
}

/** What each tracker's torrents add up to; one with two trackers counts for both */
export default function trackerTotals(torrents: Iterable<Counted>): TrackerTotal[] {
  const totals = new Map<string, TrackerTotal>();
  for (const torrent of torrents) {
    for (const host of torrent.trackerHosts) {
      const total = totals.get(host) ?? {
        host,
        torrents: 0,
        problems: 0,
        size: 0,
        uploaded: 0,
        downloaded: 0,
      };
      total.torrents++;
      if (torrent.trackerIssue) total.problems++;
      total.size += torrent.size;
      total.uploaded += torrent.uploaded;
      total.downloaded += torrent.downloaded;
      totals.set(host, total);
    }
  }
  return [...totals.values()];
}

export const ratioOf = ({ uploaded, downloaded }: { uploaded: number; downloaded: number }) =>
  downloaded > 0 ? uploaded / downloaded : uploaded > 0 ? Infinity : 0;

/** The part all the addresses begin with, up to a whole step of the path */
export function commonStart(urls: readonly string[]): string {
  const [first = '', ...others] = urls;
  if (!others.length) return first;
  let length = first.length;
  for (const url of others) {
    let same = 0;
    while (same < length && url[same] === first[same]) same++;
    length = same;
  }
  return first.slice(0, first.lastIndexOf('/', length - 1) + 1);
}
