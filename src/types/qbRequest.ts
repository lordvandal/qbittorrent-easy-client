import type { TorrentId } from './index';
import type { OwnedLink, PageAnchor } from '../tools/ownedTorrents';

/**
 * What the pages ask of qBittorrent beyond the torrent list: its search, its
 * RSS reader, and the small things only one torrent or one peer is about.
 * They all travel in one message, 'qbRequest', and each has its own answer.
 */
export interface QbRequests {
  searchStart: { args: { pattern: string; category: string; plugins: string }; answer: number };
  searchResults: { args: { id: number; offset: number }; answer: SearchPage };
  /** Stopped and forgotten: qBittorrent keeps only a few searches at a time */
  searchStop: { args: { id: number }; answer: void };
  searchPlugins: { args: object; answer: SearchPlugin[] };
  searchPluginChange: {
    args: { change: 'install' | 'remove' | 'enable' | 'disable' | 'update'; name?: string };
    answer: void;
  };
  rssRead: { args: object; answer: RssState };
  rssAddFeed: { args: { url: string }; answer: void };
  rssRemoveFeed: { args: { path: string }; answer: void };
  rssRefresh: { args: { path: string }; answer: void };
  rssMarkRead: { args: { path: string; articleId?: string }; answer: void };
  rssSaveRule: { args: { name: string; rule: RssRule; previousName?: string }; answer: void };
  rssRemoveRule: { args: { name: string }; answer: void };
  rssSwitch: { args: { key: 'reading' | 'downloading'; on: boolean }; answer: void };
  exportTorrent: { args: { id: TorrentId }; answer: { name: string; base64: string } };
  setComment: { args: { id: TorrentId; comment: string }; answer: void };
  /** How many of them the torrent took */
  addPeers: { args: { id: TorrentId; peers: string[] }; answer: number };
  banPeer: { args: { peer: string }; answer: void };
  /** Names of the other torrents that use files of these */
  sharedFiles: { args: { ids: TorrentId[] }; answer: string[] };
  /** Torrents that seed the same files, each group once */
  fileGroups: { args: object; answer: FileGroup[] };
  /** The addresses of a tracker, and how many torrents have each */
  trackerUrls: { args: { host: string }; answer: { url: string; torrents: number }[] };
  /** In every address of the tracker, a part of it for another */
  replaceTracker: {
    args: { host: string; find: string; replacement: string };
    answer: { changed: number; failed: number; error?: string };
  };
  /** Which links of a page lead to torrents that are here already */
  findOwned: { args: { links: PageAnchor[]; pageUrl: string }; answer: OwnedLink[] };
}

export interface FileGroup {
  hashes: string[];
  /** What the files take on the disk, each counted once */
  used: number;
}

export type QbRequestKind = keyof QbRequests;

export type QbRequest = {
  [K in QbRequestKind]: { kind: K } & QbRequests[K]['args'];
}[QbRequestKind];

export interface SearchResult {
  name: string;
  url: string;
  size: number;
  seeds: number;
  leeches: number;
  engine: string;
  /** The page that describes it */
  page: string;
  /** Seconds since 1970; 0 when the engine did not say */
  date: number;
}

export interface SearchPage {
  running: boolean;
  total: number;
  results: SearchResult[];
}

export interface SearchPlugin {
  name: string;
  title: string;
  version: string;
  url: string;
  enabled: boolean;
  categories: { id: string; name: string }[];
}

export interface RssArticle {
  id: string;
  title: string;
  /** Seconds since 1970; 0 when unknown */
  date: number;
  torrentUrl: string;
  link: string;
  read: boolean;
}

export interface RssFeed {
  /** Where it is among qBittorrent's folders: 'Shows\\My feed' */
  path: string;
  title: string;
  url: string;
  loading: boolean;
  failed: boolean;
  articles: RssArticle[];
}

/** The fields the add-on edits; the rest of a rule is kept as it came */
export interface RssRule {
  enabled: boolean;
  mustContain: string;
  mustNotContain: string;
  useRegex: boolean;
  episodeFilter: string;
  smartFilter: boolean;
  affectedFeeds: string[];
  category: string;
  tags: string[];
}

export interface RssState {
  /** qBittorrent reads the feeds at all */
  reading: boolean;
  /** ...and downloads what the rules match */
  downloading: boolean;
  feeds: RssFeed[];
  rules: Record<string, RssRule>;
}
