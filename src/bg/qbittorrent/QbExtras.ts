import type QbittorrentTransport from './QbittorrentTransport';
import type { QbFile, QbTorrent } from './mapping';
import { arrayBufferToBase64 } from '../../tools/binaryConversion';
import { getMessage } from '../../tools/i18n';
import findOwned from '../../tools/ownedTorrents';
import type {
  FileGroup,
  QbRequest,
  QbRequestKind,
  QbRequests,
  RssArticle,
  RssFeed,
  RssRule,
  RssState,
  SearchPage,
  SearchPlugin,
} from '../../types/qbRequest';
import type { TorrentId } from '../../types';

type Handlers = {
  [K in QbRequestKind]: (args: QbRequests[K]['args']) => Promise<QbRequests[K]['answer']>;
};

interface RawPlugin {
  name: string;
  fullName: string;
  version: string;
  url: string;
  enabled: boolean;
  supportedCategories?: ({ id: string; name: string } | string)[];
}

interface RawFeed {
  uid: string;
  url: string;
  title?: string;
  isLoading?: boolean;
  hasError?: boolean;
  articles?: Record<string, unknown>[];
}

type RawRule = Record<string, unknown>;

/** A page of results: an engine can answer with thousands */
const RESULTS_PER_READ = 500;

/** Torrents whose files are compared one by one before a removal, at most */
const MAX_COMPARED = 60;

/** Requests at once, when each torrent has to be asked about */
const AT_ONCE = 6;

/** A page full of links asks again as it grows */
const OWNED_MAX_AGE = 5000;

/** Does a job for each item, a few at a time */
async function each<T>(items: readonly T[], job: (item: T) => Promise<void>): Promise<void> {
  const queue = [...items];
  await Promise.all(
    Array.from({ length: Math.min(AT_ONCE, queue.length) }, async () => {
      for (let item = queue.shift(); item !== undefined; item = queue.shift()) await job(item);
    })
  );
}

/** How long a plugin is waited for after qBittorrent was told to install it */
const INSTALL_CHECKS = 10;
const INSTALL_DELAY = 1000;

const text = (value: unknown): string => (typeof value === 'string' ? value : '');
const texts = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];

const slashes = (path: string): string => path.replace(/\\/g, '/').replace(/\/+$/, '');

/** One of the paths is the other, or holds it */
const overlaps = (a: string, b: string): boolean =>
  a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);

/** A date as the feeds give it, in seconds since 1970 */
function dateOf(value: unknown): number {
  const time = typeof value === 'string' ? Date.parse(value) : NaN;
  return Number.isFinite(time) ? Math.trunc(time / 1000) : 0;
}

/** qBittorrent's tree of folders and feeds, as a flat list */
export function flattenFeeds(tree: Record<string, unknown>, parent = ''): RssFeed[] {
  const feeds: RssFeed[] = [];
  for (const [name, item] of Object.entries(tree)) {
    if (typeof item !== 'object' || item === null) continue;
    const path = parent ? `${parent}\\${name}` : name;
    const raw = item as RawFeed;
    if (typeof raw.uid !== 'string' || typeof raw.url !== 'string') {
      feeds.push(...flattenFeeds(item as Record<string, unknown>, path));
      continue;
    }
    feeds.push({
      path,
      // A feed added by its address alone is named after it
      title: name === raw.url ? raw.title || name : name,
      url: raw.url,
      loading: raw.isLoading === true,
      failed: raw.hasError === true,
      articles: (raw.articles ?? []).map((article): RssArticle => ({
        id: text(article.id),
        title: text(article.title),
        date: dateOf(article.date),
        torrentUrl: text(article.torrentURL),
        link: text(article.link),
        read: article.isRead === true,
      })),
    });
  }
  return feeds;
}

export function readRule(raw: RawRule): RssRule {
  const params = (raw.torrentParams ?? {}) as Record<string, unknown>;
  return {
    enabled: raw.enabled !== false,
    mustContain: text(raw.mustContain),
    mustNotContain: text(raw.mustNotContain),
    useRegex: raw.useRegex === true,
    episodeFilter: text(raw.episodeFilter),
    smartFilter: raw.smartFilter === true,
    affectedFeeds: texts(raw.affectedFeeds),
    category: text(params.category) || text(raw.assignedCategory),
    tags: texts(params.tags),
  };
}

/** The rule as edited, over what qBittorrent had: its other fields stay */
export function writeRule(rule: RssRule, before: RawRule = {}): RawRule {
  const { category, tags, ...own } = rule;
  return {
    ...before,
    ...own,
    // Where it was until 4.6, and where it is since
    assignedCategory: category,
    torrentParams: { ...((before.torrentParams ?? {}) as object), category, tags },
  };
}

/** qBittorrent's search, RSS reader and single-torrent extras, for the pages */
export default class QbExtras {
  constructor(private readonly transport: QbittorrentTransport) {}

  run(request: QbRequest): Promise<unknown> {
    const { kind, ...args } = request;
    const handler = (this.handlers as Record<string, unknown>)[kind] as
      ((args: unknown) => Promise<unknown>) | undefined;
    if (!handler) return Promise.reject(new Error(`Unknown request: ${kind}`));
    return handler(args);
  }

  private post = (path: string, form: Record<string, string>) =>
    this.transport.call(path, { form, method: 'POST' });

  private async hashOf(id: TorrentId): Promise<string> {
    const [hash] = await this.transport.hashesOf([id]);
    if (!hash) throw new Error('Torrent not found');
    return hash;
  }

  private handlers: Handlers = {
    // ----------------------------------------------------------- Search
    searchStart: async ({ pattern, category, plugins }) => {
      const answer = await this.post('search/start', { pattern, category, plugins });
      return (JSON.parse(answer) as { id: number }).id;
    },
    searchResults: async ({ id, offset }): Promise<SearchPage> => {
      const page = await this.transport.callJson<{
        status: string;
        total: number;
        results: Record<string, unknown>[];
      }>('search/results', {
        query: { id: String(id), offset: String(offset), limit: String(RESULTS_PER_READ) },
      });
      return {
        running: page.status === 'Running',
        total: page.total,
        results: page.results.map((result) => ({
          name: text(result.fileName),
          url: text(result.fileUrl),
          size: Number(result.fileSize ?? -1),
          seeds: Number(result.nbSeeders ?? -1),
          leeches: Number(result.nbLeechers ?? -1),
          engine: text(result.engineName),
          page: text(result.descrLink),
          date: Math.max(0, Number(result.pubDate ?? 0)),
        })),
      };
    },
    searchStop: async ({ id }) => {
      const form = { id: String(id) };
      // Finished already, it cannot be stopped; it still has to be deleted
      await this.post('search/stop', form).catch(() => {});
      await this.post('search/delete', form).catch(() => {});
    },
    searchPlugins: async () => {
      const plugins = await this.transport.callJson<RawPlugin[]>('search/plugins');
      return plugins.map((plugin): SearchPlugin => ({
        name: plugin.name,
        title: plugin.fullName || plugin.name,
        version: plugin.version ?? '',
        url: plugin.url ?? '',
        enabled: plugin.enabled,
        categories: (plugin.supportedCategories ?? []).map((category) =>
          typeof category === 'string' ? { id: category, name: category } : category
        ),
      }));
    },
    searchPluginChange: async ({ change, name = '' }) => {
      if (change === 'install') await this.installPlugin(name);
      else if (change === 'remove') await this.post('search/uninstallPlugin', { names: name });
      else if (change === 'update') await this.post('search/updatePlugins', {});
      else {
        const enable = String(change === 'enable');
        await this.post('search/enablePlugin', { names: name, enable });
      }
    },

    // -------------------------------------------------------------- RSS
    rssRead: async (): Promise<RssState> => {
      const [items, rules, prefs] = await Promise.all([
        this.transport.callJson<Record<string, unknown>>('rss/items', {
          query: { withData: 'true' },
        }),
        this.transport.callJson<Record<string, RawRule>>('rss/rules'),
        this.transport.callJson<Record<string, unknown>>('app/preferences'),
      ]);
      return {
        reading: prefs.rss_processing_enabled === true,
        downloading: prefs.rss_auto_downloading_enabled === true,
        feeds: flattenFeeds(items),
        rules: Object.fromEntries(
          Object.entries(rules).map(([name, rule]) => [name, readRule(rule)])
        ),
      };
    },
    rssAddFeed: async ({ url }) => {
      await this.post('rss/addFeed', { url, path: '' });
    },
    rssRemoveFeed: async ({ path }) => {
      await this.post('rss/removeItem', { path });
    },
    rssRefresh: async ({ path }) => {
      await this.post('rss/refreshItem', { itemPath: path });
    },
    rssMarkRead: async ({ path, articleId }) => {
      await this.post('rss/markAsRead', { itemPath: path, ...(articleId && { articleId }) });
    },
    rssSaveRule: async ({ name, rule, previousName }) => {
      const renamed = previousName !== undefined && previousName !== name;
      const rules = await this.transport.callJson<Record<string, RawRule>>('rss/rules');
      if (renamed) {
        // qBittorrent would refuse it in silence
        if (rules[name]) throw new Error(`"${name}" exists already`);
        await this.post('rss/renameRule', { ruleName: previousName, newRuleName: name });
      }
      const ruleDef = JSON.stringify(writeRule(rule, rules[previousName ?? name]));
      await this.post('rss/setRule', { ruleName: name, ruleDef });
    },
    rssRemoveRule: async ({ name }) => {
      await this.post('rss/removeRule', { ruleName: name });
    },
    rssSwitch: async ({ key, on }) => {
      const pref = key === 'reading' ? 'rss_processing_enabled' : 'rss_auto_downloading_enabled';
      await this.post('app/setPreferences', { json: JSON.stringify({ [pref]: on }) });
    },

    // ----------------------------------------------- One torrent, one peer
    exportTorrent: async ({ id }) => {
      const hash = await this.hashOf(id);
      const bytes = await this.transport.callBinary('torrents/export', { query: { hash } });
      return {
        name: this.transport.knownTorrents().find((torrent) => torrent.hash === hash)?.name ?? hash,
        base64: arrayBufferToBase64(bytes),
      };
    },
    setComment: async ({ id, comment }) => {
      await this.post('torrents/setComment', { hashes: await this.hashOf(id), comment });
    },
    addPeers: async ({ id, peers }) => {
      const hash = await this.hashOf(id);
      const answer = await this.post('torrents/addPeers', {
        hashes: hash,
        peers: peers.join('|'),
      });
      const added = JSON.parse(answer) as Record<string, { added?: number }>;
      return added[hash]?.added ?? 0;
    },
    banPeer: async ({ peer }) => {
      await this.post('transfer/banPeers', { peers: peer });
    },
    sharedFiles: ({ ids }) => this.sharedFiles(ids),
    fileGroups: () => this.fileGroups(),
    findOwned: async ({ links, pageUrl }) => {
      await this.transport.refresh(OWNED_MAX_AGE);
      return findOwned(links, pageUrl, this.transport.knownTorrents());
    },

    // --------------------------------------------------------- Trackers
    trackerUrls: async ({ host }) => {
      await this.transport.refresh();
      return this.transport
        .trackersOf(host)
        .map(([url, hashes]) => ({ url, torrents: hashes.length }))
        .sort((a, b) => b.torrents - a.torrents);
    },
    replaceTracker: ({ host, find, replacement }) => this.replaceTracker(host, find, replacement),
  };

  /**
   * qBittorrent fetches and tries a plugin after it has answered, and tells
   * nobody how that went: the list of plugins does, or else its log.
   */
  private async installPlugin(source: string): Promise<void> {
    const list = async () =>
      (await this.transport.callJson<RawPlugin[]>('search/plugins'))
        .map(({ name, version }) => `${name} ${version}`)
        .join('\n');
    const log = (after: number) =>
      this.transport
        .callJson<{ id: number; message: string }[]>('log/main', {
          query: { last_known_id: String(after) },
        })
        .catch(() => []);
    const before = await list();
    const lastId = (await log(-1)).pop()?.id ?? -1;
    await this.post('search/installPlugin', { sources: source });
    for (let check = 0; check < INSTALL_CHECKS; check++) {
      await new Promise((resolve) => setTimeout(resolve, INSTALL_DELAY));
      if ((await list()) !== before) return;
    }
    const said = (await log(lastId)).filter(({ message }) => /plugin|python|nova/i.test(message));
    throw new Error(
      [getMessage('searchNotInstalled'), ...said.map(({ message }) => message)].join('\n')
    );
  }

  /** Tells how many changed; one that could not does not stop the others */
  private async replaceTracker(host: string, find: string, replacement: string) {
    await this.transport.refresh();
    const jobs = this.transport.trackersOf(host).flatMap(([url, hashes]) => {
      const next = url.replace(find, () => replacement);
      return find && next !== url ? hashes.map((hash) => ({ hash, url, next })) : [];
    });
    for (const { next } of jobs) {
      // Checked before the first is changed: qBittorrent takes nearly anything
      if (!URL.canParse(next) || !/^(?:https?|udp|wss?):$/.test(new URL(next).protocol)) {
        throw new Error(`${getMessage('OV_FL_ERROR')}: ${next}`);
      }
    }
    let changed = 0;
    let error: string | undefined;
    await each(jobs, async ({ hash, url, next }) => {
      try {
        // Until 5.1 the first was called origUrl
        await this.post('torrents/editTracker', { hash, url, origUrl: url, newUrl: next });
        changed++;
      } catch (err) {
        error ??= (err as Error).message;
      }
    });
    await this.transport.refresh();
    return { changed, failed: jobs.length - changed, ...(error !== undefined && { error }) };
  }

  /** Where each file of a torrent is, and its size */
  private async filesOf(torrent: QbTorrent): Promise<Map<string, number>> {
    const unfinished = torrent.progress < 1 && torrent.download_path;
    const folder = slashes((unfinished && torrent.download_path) || torrent.save_path);
    const list = await this.transport.callJson<QbFile[]>('torrents/files', {
      query: { hash: torrent.hash },
    });
    return new Map(list.map((file) => [`${folder}/${slashes(file.name)}`, file.size]));
  }

  /**
   * The torrents that seed the same files, in groups. The same place and the
   * same size are the same files; only where the sizes differ, or one lies
   * inside another's folder, are the files read and compared.
   */
  private async fileGroups(): Promise<FileGroup[]> {
    await this.transport.refresh();
    const placed = this.transport
      .knownTorrents()
      .map((torrent) => ({ torrent, place: slashes(torrent.content_path ?? '') }))
      .filter(({ torrent, place }) => place && torrent.total_size > 0)
      // With the slash, what is inside a folder comes right after it
      .sort((a, b) => (`${a.place}/` < `${b.place}/` ? -1 : 1));

    const near: (typeof placed)[] = [];
    for (const item of placed) {
      const last = near[near.length - 1];
      if (last && overlaps(last[0].place, item.place)) last.push(item);
      else near.push([item]);
    }

    const groups: FileGroup[] = [];
    await each(
      near.filter((items) => items.length > 1),
      async (items) => {
        const [{ torrent: first, place }] = items;
        const same = items.every(
          (item) => item.place === place && item.torrent.total_size === first.total_size
        );
        if (same) {
          groups.push({ hashes: items.map(({ torrent }) => torrent.hash), used: first.total_size });
          return;
        }
        // Torrents joined by any file they have in common
        let joined: { hashes: string[]; files: Map<string, number> }[] = [];
        for (const { torrent } of items) {
          const own = await this.filesOf(torrent);
          const met = joined.filter(({ files }) => [...own.keys()].some((file) => files.has(file)));
          joined = joined.filter((group) => !met.includes(group));
          joined.push({
            hashes: [...met.flatMap(({ hashes }) => hashes), torrent.hash],
            files: new Map([...met.flatMap(({ files }) => [...files]), ...own]),
          });
        }
        for (const { hashes, files } of joined) {
          if (hashes.length < 2) continue;
          groups.push({ hashes, used: [...files.values()].reduce((sum, size) => sum + size, 0) });
        }
      }
    );
    return groups.sort((a, b) => b.used - a.used);
  }

  /**
   * The torrents, other than these, that seed files these would take with
   * them. Only a torrent whose content lies in the same place is worth
   * reading; there the files are compared, since one folder can hold several
   * torrents with nothing in common.
   */
  private async sharedFiles(ids: TorrentId[]): Promise<string[]> {
    const removed = new Set(await this.transport.hashesOf(ids));
    const all = this.transport.knownTorrents();
    const placeOf = (torrent: QbTorrent) => slashes(torrent.content_path ?? '');
    const places = (torrent: QbTorrent, others: QbTorrent[]) => {
      const place = placeOf(torrent);
      return place
        ? others.filter((other) => placeOf(other) && overlaps(place, placeOf(other)))
        : [];
    };

    const going = all.filter((torrent) => removed.has(torrent.hash));
    const staying = all.filter((torrent) => !removed.has(torrent.hash));
    const pairs = going
      .map((torrent) => ({ torrent, near: places(torrent, staying) }))
      .filter(({ near }) => near.length > 0);
    const candidates = [...new Set(pairs.flatMap(({ near }) => near))];
    const involved = [...pairs.map(({ torrent }) => torrent), ...candidates];
    // Too many to read: named as they are, a warning too many beats one too few
    if (involved.length > MAX_COMPARED) return candidates.map((torrent) => torrent.name);

    const files = new Map<string, Set<string>>();
    await Promise.all(
      involved.map(async (torrent) => {
        files.set(torrent.hash, new Set((await this.filesOf(torrent)).keys()));
      })
    );
    const lost = new Set(pairs.flatMap(({ torrent }) => [...(files.get(torrent.hash) ?? [])]));
    return candidates
      .filter((torrent) => [...(files.get(torrent.hash) ?? [])].some((file) => lost.has(file)))
      .map((torrent) => torrent.name);
  }
}
