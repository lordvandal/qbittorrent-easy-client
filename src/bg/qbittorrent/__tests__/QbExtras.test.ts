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

describe('torrents that seed the same files', () => {
  const sized = (letter: string, content: string, size: number) =>
    ({ ...torrent(letter, content), total_size: size }) as QbTorrent;
  const groups = async (torrents: QbTorrent[], files: Record<string, [string, number][]> = {}) => {
    const callJson = vi.fn((_path: string, { query }: { query: { hash: string } }) =>
      Promise.resolve(files[query.hash[0]].map(([name, size]) => ({ name, size })))
    );
    const refresh = () => Promise.resolve();
    const knownTorrents = () => torrents;
    const qb = new QbExtras({
      callJson,
      refresh,
      knownTorrents,
    } as unknown as QbittorrentTransport);
    const found = (await qb.run({ kind: 'fileGroups' })) as { hashes: string[]; used: number }[];
    return {
      asked: callJson.mock.calls.length,
      found: found.map(({ hashes, used }) => [
        hashes
          .map((one) => one[0])
          .sort()
          .join(''),
        used,
      ]),
    };
  };

  it('takes the same place and size for the same files, without asking', async () => {
    const { found, asked } = await groups([
      sized('a', '/data/Film', 9),
      sized('c', '/data/Film 2', 9),
      sized('b', '/data/Film', 9),
    ]);
    expect(found).toEqual([['ab', 9]]);
    expect(asked).toBe(0);
  });

  it('compares files where the sizes differ, and counts each once', async () => {
    const { found } = await groups(
      [sized('a', '/data/Show', 3), sized('b', '/data/Show/1', 1), sized('c', '/data/Show', 4)],
      {
        a: [
          ['Show/1', 1],
          ['Show/2', 2],
        ],
        b: [['Show/1', 1]],
        c: [['Show/3', 4]],
      }
    );
    expect(found).toEqual([['ab', 3]]);
  });

  it('joins two groups that a third torrent has files of', async () => {
    const { found } = await groups(
      [sized('a', '/data/S', 1), sized('b', '/data/S', 2), sized('c', '/data/S', 3)],
      {
        a: [['S/1', 1]],
        b: [['S/2', 2]],
        c: [
          ['S/1', 1],
          ['S/2', 2],
        ],
      }
    );
    expect(found).toEqual([['abc', 3]]);
  });
});

describe('a new address for a tracker', () => {
  const replace = async (find: string, replacement: string, fail = '') => {
    const call = vi.fn((_path: string, { form }: { form: Record<string, string> }) =>
      form.hash === fail ? Promise.reject(new Error('Conflict')) : Promise.resolve('')
    );
    const qb = new QbExtras({
      call,
      refresh: () => Promise.resolve(),
      trackersOf: () => [
        ['https://t.org/k1/announce', ['a', 'b']],
        ['https://t.org/k2/announce', ['c']],
      ],
    } as unknown as QbittorrentTransport);
    const answer = await qb.run({ kind: 'replaceTracker', host: 't.org', find, replacement });
    return { answer, forms: call.mock.calls.map(([, { form }]) => [form.hash, form.newUrl]) };
  };

  it('changes a part of every address, and only where it is', async () => {
    expect(await replace('t.org', 'new.org')).toEqual({
      answer: { changed: 3, failed: 0 },
      forms: [
        ['a', 'https://new.org/k1/announce'],
        ['b', 'https://new.org/k1/announce'],
        ['c', 'https://new.org/k2/announce'],
      ],
    });
    expect((await replace('k2', 'k3')).forms).toEqual([['c', 'https://t.org/k3/announce']]);
  });

  it('goes on after one that could not be changed', async () => {
    const { answer } = await replace('t.org', 'new.org', 'b');
    expect(answer).toEqual({ changed: 2, failed: 1, error: 'Conflict' });
  });

  it('changes nothing for an address that is none', async () => {
    await expect(replace('https://', 'htp//')).rejects.toThrow('htp//t.org');
    expect((await replace('', 'x')).forms).toEqual([]);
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
