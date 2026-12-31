import { describe, expect, it, vi } from 'vitest';
import SpaceGuard from '../SpaceGuard';

const notify = vi.fn();
const watch = async (torrents: (object | undefined)[], free = 50) => {
  notify.mockClear();
  const getTorrent = vi.fn(
    async () => (torrents.length > 1 ? torrents.shift() : torrents[0]) as never
  );
  await new SpaceGuard(
    { getTorrent, getFreeSpace: async () => free, getDefaultFolder: () => '/data', notify },
    0
  ).watch('h');
};
const torrent = {
  name: 'a',
  progress: 0,
  total_size: 100,
  amount_left: 100,
  save_path: '/data/films',
};

describe('SpaceGuard', () => {
  it('tells what is missing, once a magnet has its size', async () => {
    await watch([{ ...torrent, total_size: -1, amount_left: 0 }, torrent]);
    expect(notify).toHaveBeenCalledExactlyOnceWith('a', 100, 50);
  });

  it.each([
    ['there is room', torrent, 100],
    ['the files are there already', { ...torrent, amount_left: 10 }, 50],
    ['it goes to a folder elsewhere', { ...torrent, save_path: '/data2' }, 50],
    ['it is gone', undefined, 50],
  ])('says nothing when %s', async (_why, value, free) => {
    await watch([value], free);
    expect(notify).not.toHaveBeenCalled();
  });
});
