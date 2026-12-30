import type { IRootStore } from '../stores/RootStore';
import callApi from './callApi';

/**
 * Stores what puts another server to work (see tools/servers.ts) and shows its
 * list. The background reads the settings anew before it answers, so what
 * comes back is already the new server's.
 */
export default async function moveToServer(
  rootStore: IRootStore,
  settings: object | null
): Promise<void> {
  if (!settings || !rootStore.config) return;
  await rootStore.config.setOptions({ ...settings });
  if (!rootStore.config.hostname) return;
  try {
    await callApi({ action: 'updateSettings' });
    await callApi({ action: 'updateTorrentList', force: true });
  } finally {
    await (rootStore as unknown as { syncClient: () => Promise<void> }).syncClient();
  }
}
