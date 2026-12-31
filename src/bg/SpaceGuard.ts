import getLogger from '../tools/getLogger';
import type { QbTorrent } from './qbittorrent/mapping';

const logger = getLogger('SpaceGuard');

/** A magnet has no size until its peers have told it */
const CHECKS = 12;
const DELAY = 5000;

const slashes = (path: string): string => path.replace(/\\/g, '/').replace(/\/+$/, '');

interface SpaceGuardOptions {
  getTorrent: (hash: string) => Promise<QbTorrent | undefined>;
  getFreeSpace: () => Promise<number>;
  /** The folder whose disk qBittorrent tells the space of */
  getDefaultFolder: () => string | undefined;
  notify: (name: string, needed: number, free: number) => void;
}

/** Says when a torrent added without a window does not fit on the disk */
export default class SpaceGuard {
  constructor(
    private readonly options: SpaceGuardOptions,
    private readonly delay = DELAY
  ) {}

  async watch(hash: string): Promise<void> {
    try {
      for (let check = 0; check < CHECKS; check++) {
        await new Promise((resolve) => setTimeout(resolve, this.delay));
        const torrent = await this.options.getTorrent(hash);
        if (!torrent || torrent.progress >= 1) return;
        const needed = torrent.amount_left ?? 0;
        if (torrent.total_size <= 0 || needed <= 0) continue;
        const folder = this.options.getDefaultFolder();
        // Elsewhere it can be another disk, of which nothing is known
        if (!folder || !`${slashes(torrent.save_path)}/`.startsWith(`${slashes(folder)}/`)) return;
        const free = await this.options.getFreeSpace();
        if (needed > free) this.options.notify(torrent.name, needed, free);
        return;
      }
    } catch (err) {
      logger.error('watch error', err);
    }
  }
}
