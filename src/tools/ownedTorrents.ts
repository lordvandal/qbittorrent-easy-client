import { isDownloadAddress, isTorrentAddress } from './findTorrentInPage';
import { magnetInfo } from './infoHash';
import { magnetFromUrl } from './magnet';

/** A link of a page, as the page shows it */
export interface PageAnchor {
  href: string;
  text: string;
}

/** What is known of a torrent of the server */
export interface KnownTorrent {
  hash: string;
  name: string;
  comment?: string;
  progress: number;
}

export interface OwnedLink {
  /** Which of the links given */
  index: number;
  hash: string;
  progress: number;
}

/** Shorter than this, a name is a word that many links share */
const MIN_NAME = 12;

/** "Some.Name-GRP.torrent" and "Some Name-GRP" are one name */
const nameKey = (name: string): string =>
  name
    .toLowerCase()
    .replace(/\.torrent$/, '')
    .replace(/[\s._]+/g, ' ')
    .trim();

interface Address {
  place: string;
  query: URLSearchParams;
}

function addressOf(text: string): Address | null {
  try {
    const { protocol, host, pathname, searchParams } = new URL(text);
    if (!/^https?:$/.test(protocol)) return null;
    const place = `${host.replace(/^www\./, '')}${pathname.replace(/\/+$/, '')}`;
    return { place, query: searchParams };
  } catch {
    return null;
  }
}

/** A site's front page is in the comment of many torrents, and is none of them */
const saysWhich = ({ place, query }: Address): boolean => place.includes('/') || query.size > 0;

/**
 * Which links of a page lead to torrents the server has: magnets by their
 * hash, pages by the address the torrent has in its comment, where private
 * trackers put the page it came from, and the rest by the whole name.
 */
export default function findOwned(
  anchors: readonly PageAnchor[],
  pageUrl: string,
  torrents: readonly KnownTorrent[]
): OwnedLink[] {
  const byHash = new Map(torrents.map((torrent) => [torrent.hash.toLowerCase(), torrent]));
  const byName = new Map<string, KnownTorrent>();
  const byPlace = new Map<string, { query: URLSearchParams; torrent: KnownTorrent }[]>();
  for (const torrent of torrents) {
    const key = nameKey(torrent.name);
    if (key.length >= MIN_NAME) byName.set(key, torrent);
    const address = addressOf(/https?:\/\/\S+/i.exec(torrent.comment ?? '')?.[0] ?? '');
    if (!address || !saysWhich(address)) continue;
    const known = byPlace.get(address.place);
    if (known) known.push({ query: address.query, torrent });
    else byPlace.set(address.place, [{ query: address.query, torrent }]);
  }
  /** Its page: with more in the address than the comment has, but nothing else in its place */
  const byAddress = (href: string): KnownTorrent | undefined => {
    const address = addressOf(href);
    if (!address) return undefined;
    return byPlace
      .get(address.place)
      ?.find(({ query }) => [...query].every(([key, value]) => address.query.get(key) === value))
      ?.torrent;
  };

  const downloads = anchors.flatMap(({ href }, index) =>
    isTorrentAddress(href) || isDownloadAddress(href, pageUrl) ? [{ href, index }] : []
  );
  // On the page of one torrent, its one download link is that torrent's
  const here = byAddress(pageUrl);
  const only = here && new Set(downloads.map(({ href }) => href)).size === 1 ? downloads[0] : null;

  const found: OwnedLink[] = [];
  anchors.forEach(({ href, text }, index) => {
    const magnet = magnetFromUrl(href);
    const hash = magnet ? magnetInfo(magnet).hash : undefined;
    // A magnet says exactly what it is: a like name is another version of it
    const torrent = hash
      ? byHash.get(hash.toLowerCase())
      : ((index === only?.index ? here : undefined) ??
        byAddress(href) ??
        byName.get(nameKey(text)));
    if (torrent) found.push({ index, hash: torrent.hash, progress: torrent.progress });
  });
  return found;
}
