import type { TorrentId } from '../types';
import { base64ToArrayBuffer } from './binaryConversion';
import qbRequest from './qbRequest';

/** The browser starts reading the file only after the click returns */
const REVOKE_DELAY = 60_000;

/** Saves the .torrent of a torrent the server has */
export default async function saveTorrentFile(id: TorrentId): Promise<void> {
  const { name, base64 } = await qbRequest('exportTorrent', { id });
  const file = new Blob([base64ToArrayBuffer(base64)], { type: 'application/x-bittorrent' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(file);
  link.download = `${name.replace(/[\\/:*?"<>|]/g, '_')}.torrent`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), REVOKE_DELAY);
}
