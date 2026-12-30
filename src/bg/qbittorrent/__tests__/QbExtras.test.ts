import { describe, expect, it, vi } from 'vitest';
import QbExtras, { flattenFeeds, readRule, writeRule } from '../QbExtras';
import type QbittorrentTransport from '../QbittorrentTransport';
import type { QbTorrent } from '../mapping';

const hash = (letter: string) => letter.repeat(40);

const torrent = (letter: string, content: string, save = '/data') =>
  ({
    hash: hash(letter),
    name: letter,
    progress: 1,
    save_path: save,
    content_path: content,
  }) as QbTorrent;

function extras(torrents: QbTorrent[], files: Record<string, string[]>) {
  const callJson = vi.fn((_path: string, { query }: { query: { hash: string } }) =>
    Promise.resolve(files[query.hash[0]].map((name) => ({ name })))
  );
  const transport = {
    hashesOf: (ids: string[]) => Promise.resolve(ids),
    knownTorrents: () => torrents,
    callJson,
  } as unknown as QbittorrentTransport;
  return { extras: new QbExtras(transport), callJson };
}

describe('files other torrents use too', () => {
  it('names the one that has the same file', async () => {
    const { extras: qb } = extras(
      [torrent('a', '/data/Film'), torrent('b', '/data/Film'), torrent('c', '/data/Other')],
      { a: ['Film/film.mkv', 'Film/a.nfo'], b: ['Film/film.mkv'] }
    );
    expect(await qb.run({ kind: 'sharedFiles', ids: [hash('a')] })).toEqual(['b']);
  });

  it('is quiet about a folder two torrents fill with different files', async () => {
    const { extras: qb } = extras([torrent('a', '/data/Show'), torrent('b', '/data/Show')], {
      a: ['Show/1.mkv'],
      b: ['Show/2.mkv'],
    });
    expect(await qb.run({ kind: 'sharedFiles', ids: [hash('a')] })).toEqual([]);
  });

  it('finds a single file inside the folder of another, saved apart', async () => {
    const { extras: qb } = extras(
      [torrent('a', '/data/Show'), torrent('b', '/data/Show/1.mkv', '/data/Show')],
      { a: ['Show/1.mkv', 'Show/2.mkv'], b: ['1.mkv'] }
    );
    expect(await qb.run({ kind: 'sharedFiles', ids: [hash('a')] })).toEqual(['b']);
  });

  it('asks for no files when nothing is near, or all of it goes', async () => {
    const { extras: qb, callJson } = extras(
      [torrent('a', '/data/Film'), torrent('b', '/data/Film'), torrent('c', '/data/Film 2')],
      {}
    );
    expect(await qb.run({ kind: 'sharedFiles', ids: [hash('a'), hash('b')] })).toEqual([]);
    expect(callJson).not.toHaveBeenCalled();
  });
});

describe('installing a search plugin', () => {
  const install = (lists: object[][], log: object[]) => {
    const call = vi.fn(() => Promise.resolve(''));
    let reads = 0;
    const callJson = (path: string) =>
      Promise.resolve(
        path === 'log/main' ? log.slice() : (lists[Math.min(reads++, lists.length - 1)] ?? [])
      );
    const qb = new QbExtras({ call, callJson } as unknown as QbittorrentTransport);
    return qb.run({ kind: 'searchPluginChange', change: 'install', name: 'https://a.org/x.py' });
  };

  it('is done once the plugin is there', async () => {
    vi.useFakeTimers();
    const done = install([[], [], [{ name: 'x', version: '1.0' }]], []);
    await vi.runAllTimersAsync();
    await expect(done).resolves.toBeUndefined();
    vi.useRealTimers();
  });

  it('says so when it never comes, with what the log has on it', async () => {
    vi.useFakeTimers();
    const done = install([[]], [{ id: 1, message: 'Search plugin installation failed. "x"' }]);
    const failed = expect(done).rejects.toThrow('Search plugin installation failed. "x"');
    await vi.runAllTimersAsync();
    await failed;
    vi.useRealTimers();
  });
});

describe('RSS', () => {
  it('flattens the folders, naming a feed after its title', () => {
    const feeds = flattenFeeds({
      Shows: { 'https://a.org/rss': { uid: '1', url: 'https://a.org/rss', title: 'A' } },
      Mine: {
        uid: '2',
        url: 'https://b.org/rss',
        title: 'B',
        articles: [
          { id: 'x', title: 'T', date: 'Tue, 01 Dec 2026 10:00:00 +0000', torrentURL: 'magnet:?' },
        ],
      },
    });
    expect(feeds.map(({ path, title }) => [path, title])).toEqual([
      ['Shows\\https://a.org/rss', 'A'],
      ['Mine', 'Mine'],
    ]);
    expect(feeds[1].articles[0]).toMatchObject({ date: 1796119200, read: false });
  });

  it('changes a rule without losing what it does not know', () => {
    const before = {
      enabled: true,
      ignoreDays: 3,
      previouslyMatchedEpisodes: ['1x1'],
      torrentParams: { save_path: '/tv', category: 'tv', tags: [] },
    };
    const after = writeRule({ ...readRule(before), category: 'new', tags: ['x'] }, before);
    expect(after).toMatchObject({
      ignoreDays: 3,
      previouslyMatchedEpisodes: ['1x1'],
      torrentParams: { save_path: '/tv', category: 'new', tags: ['x'] },
    });
  });
});
