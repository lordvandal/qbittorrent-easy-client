// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'fs';
import QbittorrentTransport from '../QbittorrentTransport';
import { TR_STATUS } from '../mapping';

/**
 * Against a real qBittorrent, only when one is named:
 *
 *   QBT_URL=http://localhost:8080 QBT_TORRENTS=/path/to/a.torrent,/path/to/b.torrent \
 *   QBT_SAVE=/path/with/their/data npx vitest run live.integration
 *
 * QBT_KEY gives an API key. Without one the server must let this computer in
 * without signing in (its "bypass authentication" settings): Node keeps no
 * cookies, so a username and password cannot be tried from here.
 *
 * It adds the torrents, works them, and removes them again (never their data).
 */
const url = process.env.QBT_URL;
const files = (process.env.QBT_TORRENTS ?? '').split(',').filter(Boolean);
const savePath = process.env.QBT_SAVE ?? '';

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe.skipIf(!url || !files.length)(
  'a live qBittorrent',
  () => {
    const transport = new QbittorrentTransport({
      url: url ?? '',
      getConfig: () => ({
        authenticationRequired: Boolean(process.env.QBT_KEY),
        login: '',
        password: process.env.QBT_KEY ?? '',
      }),
      onConnected: () => {},
    });
    const send = (method: string, args: Record<string, unknown> = {}) =>
      transport.sendAction({ method, arguments: args });
    const list = async () =>
      (await send('torrent-get', { fields: ['id'] })).arguments.torrents as Record<
        string,
        unknown
      >[];

    const added: { id: number; hashString: string; name: string }[] = [];
    /** A call the add-on does not make itself, to set up and clean up */
    const fetchApi = (path: string, form: Record<string, string>) =>
      fetch(`${(url ?? '').replace(/\/$/, '')}/api/v2/${path}`, {
        method: 'POST',
        headers: process.env.QBT_KEY ? { Authorization: `Bearer ${process.env.QBT_KEY}` } : {},
        body: new URLSearchParams(form),
      });

    it('reads the session', async () => {
      const session = (await send('session-get')).arguments;
      expect(String(session.version)).toMatch(/^qBittorrent v\d/);
      expect(transport.rpcVersion).toBe(18);
      const stats = (await send('session-stats')).arguments;
      expect(stats['current-stats']).toBeDefined();
    });

    it('adds .torrent files, stopped, with labels, and finds them again', async () => {
      for (const file of files) {
        const metainfo = readFileSync(file).toString('base64');
        const response = await send('torrent-add', {
          metainfo,
          'download-dir': savePath,
          paused: true,
          labels: ['easy-client-test'],
        });
        const entry = (response.arguments['torrent-added'] ??
          response.arguments['torrent-duplicate']) as (typeof added)[number];
        expect(entry.hashString).toMatch(/^[0-9a-f]{40}$/);
        added.push(entry);
      }
      // Adding again is a duplicate, not a second torrent
      const again = await send('torrent-add', {
        metainfo: readFileSync(files[0]).toString('base64'),
      });
      expect(again.arguments['torrent-duplicate']).toBeDefined();

      const torrents = await list();
      for (const entry of added) {
        const torrent = torrents.find((t) => t.hashString === entry.hashString);
        expect(torrent).toBeDefined();
        expect(torrent?.labels).toContain('easy-client-test');
      }
    });

    it('starts, rechecks and stops them', async () => {
      const ids = added.map((entry) => entry.id);
      // A start or stop sent while a check runs is undone by it: qBittorrent
      // puts the torrent back as it was before the check. So wait it out.
      const settled = async () => {
        for (let i = 0; i < 30; i++) {
          const ours = (await list()).filter((t) =>
            added.some((entry) => entry.hashString === t.hashString)
          );
          const checking = [TR_STATUS.CHECK, TR_STATUS.CHECK_WAIT] as number[];
          if (!ours.some((t) => checking.includes(t.status as number))) return;
          await wait(500);
        }
      };
      await send('torrent-verify', { ids });
      await wait(500);
      await settled();
      await send('torrent-start', { ids });
      await wait(2000);
      await settled();
      let torrents = await list();
      for (const entry of added) {
        const torrent = torrents.find((t) => t.hashString === entry.hashString);
        // The data is there: checked, then seeding, or in line for it
        expect([
          TR_STATUS.SEED,
          TR_STATUS.SEED_WAIT,
          TR_STATUS.CHECK,
          TR_STATUS.CHECK_WAIT,
        ]).toContain(torrent?.status);
      }
      await send('torrent-stop', { ids });
      await wait(1000);
      await settled();
      torrents = await list();
      for (const entry of added) {
        expect(torrents.find((t) => t.hashString === entry.hashString)?.status).toBe(
          TR_STATUS.STOPPED
        );
      }
    });

    it('reads details, files, peers and trackers', async () => {
      const id = added[0].id;
      const response = await send('torrent-get', {
        fields: [
          'id',
          'comment',
          'pieceCount',
          'trackerList',
          'trackerStats',
          'files',
          'fileStats',
          'peers',
        ],
        ids: [id],
      });
      const [torrent] = response.arguments.torrents as Record<string, unknown>[];
      expect(torrent.pieceCount).toBeGreaterThan(0);
      expect(Array.isArray(torrent.files)).toBe(true);
      expect(Array.isArray(torrent.peers)).toBe(true);
      expect(typeof torrent.trackerList).toBe('string');
    });

    it('edits labels, limits, files and trackers', async () => {
      const id = added[0].id;
      await send('torrent-set', { ids: [id], labels: ['easy-client-test', 'second'] });
      await send('torrent-set', {
        ids: [id],
        downloadLimited: true,
        downloadLimit: 123,
        uploadLimited: false,
        uploadLimit: 0,
      });
      await send('torrent-set', { ids: [id], seedRatioMode: 1, seedRatioLimit: 1.5 });
      await send('torrent-set', { ids: [id], 'files-unwanted': [0] });
      await send('torrent-set', {
        ids: [id],
        trackerList: 'http://127.0.0.1:9/announce\n\nhttp://127.0.0.1:11/announce',
      });
      await send('torrent-set', { ids: [id], sequential_download: true });
      await wait(500);

      const [torrent] = (
        await send('torrent-get', {
          fields: ['id', 'trackerList', 'files', 'fileStats'],
          ids: [id],
        })
      ).arguments.torrents as Record<string, unknown>[];
      expect(torrent.labels).toEqual(expect.arrayContaining(['easy-client-test', 'second']));
      expect(torrent.downloadLimit).toBe(123);
      expect(torrent.seedRatioMode).toBe(1);
      expect(torrent.seedRatioLimit).toBe(1.5);
      expect((torrent.fileStats as { wanted: boolean }[])[0].wanted).toBe(false);
      expect(String(torrent.trackerList)).toContain('127.0.0.1:11');
      expect(torrent.sequential_download).toBe(true);
    });

    it("sets qBittorrent's own: category, switches, seeding time", async () => {
      const id = added[0].id;
      await fetchApi('torrents/createCategory', { category: 'easy-client-test', savePath: '' });
      await send('session-get');
      await send('torrent-set', { ids: [id], group: 'easy-client-test' });
      await send('torrent-set', { ids: [id], 'qbt-firstLastPiecePrio': true });
      await send('torrent-set', { ids: [id], 'qbt-seedingTimeLimit': 90 });
      await wait(1500);
      // The list comes from the incremental sync: the changes must be in it
      const torrent = (await list()).find((t) => t.hashString === added[0].hashString);
      expect(torrent?.category).toBe('easy-client-test');
      expect(torrent?.firstLastPiecePrio).toBe(true);
      expect(torrent?.seedingTimeLimit).toBe(90);
      expect(torrent?.seedRatioLimit).toBe(1.5);
      await send('torrent-set', { ids: [id], group: '', 'qbt-firstLastPiecePrio': false });
      await fetchApi('torrents/removeCategories', { categories: 'easy-client-test' });
    });

    it('renames a torrent', async () => {
      const entry = added[0];
      await send('torrent-rename-path', {
        ids: [entry.id],
        path: entry.name,
        name: `${entry.name}-renamed`,
      });
      await wait(500);
      const torrent = (await list()).find((t) => t.hashString === entry.hashString);
      expect(torrent?.name).toBe(`${entry.name}-renamed`);
      // And back, so the data on disk is where it was
      await send('torrent-rename-path', {
        ids: [entry.id],
        path: `${entry.name}-renamed`,
        name: entry.name,
      });
    });

    it('sets and restores a session speed limit', async () => {
      const before = (await send('session-get')).arguments;
      await send('session-set', { 'speed-limit-down': 777, 'speed-limit-down-enabled': true });
      const during = (await send('session-get')).arguments;
      expect(during['speed-limit-down']).toBe(777);
      expect(during['speed-limit-down-enabled']).toBe(true);
      await send('session-set', {
        'speed-limit-down': before['speed-limit-down'],
        'speed-limit-down-enabled': before['speed-limit-down-enabled'],
      });
    });

    it('switches a global share limit on with its value', async () => {
      const before = (await send('session-get')).arguments;
      await send('session-set', { seedRatioLimited: true });
      const during = (await send('session-get')).arguments;
      expect(during.seedRatioLimited).toBe(true);
      expect(during.seedRatioLimit).toBeGreaterThan(0);
      await send('session-set', { seedRatioLimited: before.seedRatioLimited });
    });

    it('makes, edits and removes a category', async () => {
      const mine = async () =>
        ((await send('session-get')).arguments['qbt-categories'] as { name: string }[]).find(
          (category) => category.name === 'easy-client-new'
        );
      await send('qbt-category', { change: 'create', name: 'easy-client-new', savePath: '' });
      expect(await mine()).toMatchObject({ savePath: '' });
      await send('qbt-category', { change: 'edit', name: 'easy-client-new', savePath: '/tmp/x' });
      expect(await mine()).toMatchObject({ savePath: '/tmp/x' });
      await send('qbt-category', { change: 'remove', name: 'easy-client-new' });
      expect(await mine()).toBeUndefined();
    });

    it('adds a .torrent with a file left out, and starts it after', async () => {
      const metainfo = readFileSync(files[files.length - 1]).toString('base64');
      await send('torrent-remove', { ids: [added[added.length - 1].hashString] });
      await wait(1500);
      const response = await send('torrent-add', {
        metainfo,
        'download-dir': savePath,
        paused: false,
        'files-unwanted': [0],
        uploadLimit: 77,
      });
      const { hashString } = response.arguments['torrent-added'] as { hashString: string };
      await wait(1500);
      const [torrent] = (
        await send('torrent-get', { fields: ['files', 'fileStats'], ids: [hashString] })
      ).arguments.torrents as Record<string, unknown>[];
      const wanted = (torrent.fileStats as { wanted: boolean }[]).map((file) => file.wanted);
      expect(wanted[0]).toBe(false);
      expect(wanted.slice(1).every(Boolean)).toBe(true);
      expect(torrent.uploadLimit).toBe(77);
      expect(torrent.status).not.toBe(TR_STATUS.STOPPED);
    });

    it('removes them, leaving the data', async () => {
      await send('torrent-remove', { ids: added.map((entry) => entry.hashString) });
      await wait(500);
      const torrents = await list();
      for (const entry of added) {
        expect(torrents.find((t) => t.hashString === entry.hashString)).toBeUndefined();
      }
    });
  },
  60_000
);
