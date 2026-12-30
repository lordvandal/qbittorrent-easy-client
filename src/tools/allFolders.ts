import normalizeDirectory from './normalizeDirectory';
import type { Folder } from '../types/bg';

/**
 * The download folders to offer: the ones set in the add-on's settings, then
 * the ones qBittorrent has (its categories), without the same path twice.
 *
 * The context menu and the dialogs all go through here, and the menu keeps
 * the index of the folder clicked: both sides must build the same list.
 */
export default function allFolders(
  configured: readonly Folder[] | undefined,
  server: readonly Folder[] | undefined
): Folder[] {
  const result: Folder[] = (configured ?? []).map(({ name, path }) => ({ name, path }));
  const seen = new Set(result.map((folder) => normalizeDirectory(folder.path)));
  for (const { name, path } of server ?? []) {
    const key = normalizeDirectory(path);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({ name, path });
  }
  return result;
}

/** The folders with one more, when it is not among them */
export function withFolder(folders: Folder[], path: string | undefined): Folder[] {
  if (!path || folders.some((folder) => folder.path === path)) return folders;
  return [...folders, { name: '', path }];
}
