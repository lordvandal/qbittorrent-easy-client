import type { FormEvent } from 'react';
import allFolders from '../../tools/allFolders';
import React, { useCallback, useMemo, useRef, useState } from 'react';
import { observer } from 'mobx-react';
import Dialog from './Dialog';
import DirectorySelect, { readDirectoryChoice } from '../DirectorySelect';
import useRootStore from '../../hooks/useRootStore';
import showError from '../../tools/showError';
import FilePicker from './FilePicker';
import AddOptions, { readAddOptions } from './AddOptions';
import { useDialogClose } from '../../hooks/useDialogClose';
import { TORRENT_ADD_FAILED } from '../../constants';
import type { SendFilesOptions } from '../../types/messages';
import withoutEllipsis from '../../tools/withoutEllipsis';
import { getMessage } from '../../tools/i18n';
import { findTorrentLinksInText } from '../../tools/magnet';

interface Folder {
  name?: string;
  path: string;
}

interface PutUrlDialogStore {
  close: () => void;
  /** A link to start with: a magnet clicked on a page */
  url?: string;
}

interface PutUrlDialogProps {
  dialogStore: PutUrlDialogStore;
}

const PutUrlDialog = observer(({ dialogStore }: PutUrlDialogProps) => {
  const rootStore = useRootStore();
  const config = rootStore?.config;
  const client = rootStore?.client;
  const handleClose = useDialogClose(dialogStore);
  // Memoised: a fresh [] per render would rebuild the handlers below each time
  const serverFolders = rootStore?.client?.settings?.serverFolders;
  const folders = useMemo(
    () =>
      allFolders(config?.folders as Folder[] | undefined, serverFolders as Folder[] | undefined),
    [config?.folders, serverFolders]
  );

  const [address, setAddress] = useState(dialogStore.url ?? '');
  // Files can be chosen for one torrent at a time
  const links = findTorrentLinksInText(address.trim());
  const single = links.length > 1 ? '' : (links[0] ?? address.trim());
  const choice = useRef<Pick<SendFilesOptions, 'filesUnwanted' | 'fileCount'> | null>(null);

  const handleSubmit = useCallback(
    (e: FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      const form = e.currentTarget;

      const urlInput = form.elements.namedItem('url') as HTMLInputElement;
      const url = urlInput.value.trim();
      if (!url) {
        // Whitespace passes the `required` check (spaces count as a value), so
        // a silent return here looked like a dead OK button — clear the field
        // and let the browser's own validation bubble explain
        urlInput.value = '';
        form.reportValidity();
        return;
      }

      // Several links pasted at once arrive on one line: each is its own
      // torrent. A hash with its label ("Info hash: …") is one of them too
      const found = findTorrentLinksInText(url);
      const urls = found.length ? found : [url];

      // Default, or a configured folder gone from under the dialog: the
      // daemon's default directory
      let directory: string | undefined = undefined;
      const directorySelect = form.elements.namedItem('directory') as HTMLSelectElement | null;
      if (directorySelect) {
        const choice = readDirectoryChoice(directorySelect.value, folders);
        if (choice.kind === 'path') directory = choice.path;
      }

      const options = readAddOptions(form);
      const withFiles =
        choice.current && urls.length === 1 ? { ...options, ...choice.current } : options;
      client?.sendFiles(urls, directory, withFiles).catch((err) => {
        // The background already notified this one
        if (err?.code === TORRENT_ADD_FAILED) return;
        showError(getMessage('OV_FL_ERROR') || 'Failed to add torrent', err);
      });

      dialogStore.close();
    },
    [client, folders, dialogStore]
  );

  return (
    <Dialog onClose={handleClose} title={withoutEllipsis(getMessage('MM_FILE_ADD_URL'))}>
      <form onSubmit={handleSubmit}>
        <div className="dialog-main">
          <label className="dialog-field">
            <span>{getMessage('torrentAddress')}</span>
            <input
              type="text"
              name="url"
              required
              value={address}
              onChange={(e) => {
                setAddress(e.target.value);
                choice.current = null;
              }}
            />
          </label>
          {client && (
            // Keyed: another link has other files
            <FilePicker
              key={single}
              source={single}
              load={(source) => client.previewTorrent(source)}
              onChange={(value) => {
                choice.current = value;
              }}
            />
          )}
          <DirectorySelect
            folders={folders}
            knownDirectories={client?.knownDirectories}
            defaultDirectory={client?.settings?.downloadDir}
          />
          {/* Folded, so the dialog stays as small as a field and two buttons */}
          <AddOptions open={Boolean(dialogStore.url)} />
        </div>
        <div className="dialog-foot">
          <button type="button" onClick={handleClose}>
            {getMessage('DLG_BTN_CANCEL')}
          </button>
          <button type="submit" className="primary">
            {getMessage('add')}
          </button>
        </div>
      </form>
    </Dialog>
  );
});

export default PutUrlDialog;
