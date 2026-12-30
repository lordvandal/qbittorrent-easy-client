import type { FormEvent } from 'react';
import React, { useCallback, useEffect, useState } from 'react';
import { observer } from 'mobx-react';
import Dialog from './Dialog';
import DialogSubject from './DialogSubject';
import useRootStore from '../../hooks/useRootStore';
import showError from '../../tools/showError';
import { useDialogClose } from '../../hooks/useDialogClose';
import useCapturedTorrentIds from '../../hooks/useCapturedTorrentIds';
import { getMessage } from '../../tools/i18n';
import qbRequest from '../../tools/qbRequest';
import stripBidiControls from '../../tools/stripBidiControls';

interface RemoveConfirmDialogStore {
  close: () => void;
  torrentIds: number[];
  deleteData: boolean;
}

interface RemoveConfirmDialogProps {
  dialogStore: RemoveConfirmDialogStore;
}

/** Names in the warning about shared files, the rest counted */
const SHOWN_NAMES = 5;

const RemoveConfirmDialog = observer(({ dialogStore }: RemoveConfirmDialogProps) => {
  const rootStore = useRootStore();
  const client = rootStore?.client;
  const handleClose = useDialogClose(dialogStore);

  // Hashes captured the moment the dialog opens — see useCapturedTorrentIds.
  // Here the stake is highest: "delete with data" on a reassigned id would
  // destroy a different torrent's files.
  const removalIds = useCapturedTorrentIds(dialogStore.torrentIds);

  // Cross-seeded torrents share their files: what goes with this one would be
  // missing from the others. Asked before the button can be pressed
  const [sharing, setSharing] = useState<string[] | 'reading' | 'unknown'>(
    dialogStore.deleteData ? 'reading' : []
  );
  useEffect(() => {
    if (!dialogStore.deleteData) return;
    qbRequest('sharedFiles', { ids: removalIds }).then(setSharing, () => setSharing('unknown'));
  }, [dialogStore, removalIds]);

  const remove = useCallback(
    (withData: boolean) => {
      if (!client) return;

      const removeMethod = withData
        ? client.torrentsRemoveTorrentFiles
        : client.torrentsRemoveTorrent;

      removeMethod(removalIds).catch((err) => {
        showError(getMessage('OV_FL_ERROR') || 'Failed to remove torrent', err);
      });

      dialogStore.close();
    },
    [client, dialogStore, removalIds]
  );
  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    remove(dialogStore.deleteData);
  };

  const { deleteData } = dialogStore;
  const several = dialogStore.torrentIds.length > 1;
  let title = getMessage(several ? 'removeMany' : 'removeOne');
  if (deleteData) title = getMessage(several ? 'removeDataMany' : 'removeDataOne');

  return (
    <Dialog onClose={handleClose} title={title} isAlert>
      <form onSubmit={handleSubmit}>
        <div className="dialog-main">
          <DialogSubject torrentIds={dialogStore.torrentIds} />
          <p>
            {deleteData ? (
              <strong>{getMessage('removeErasesData')}</strong>
            ) : (
              getMessage('removeKeepsData')
            )}
          </p>
          {sharing === 'reading' && <p className="hint">{getMessage('sharedFilesReading')}</p>}
          {sharing === 'unknown' && <p className="hint">{getMessage('sharedFilesUnknown')}</p>}
          {Array.isArray(sharing) && sharing.length > 0 && (
            <div role="alert" className="shared-files">
              <p>{getMessage('sharedFilesWarning')}</p>
              <ul>
                {sharing.slice(0, SHOWN_NAMES).map((name, index) => (
                  <li key={index}>{stripBidiControls(name)}</li>
                ))}
              </ul>
              {sharing.length > SHOWN_NAMES && (
                <p>{getMessage('andMore', String(sharing.length - SHOWN_NAMES))}</p>
              )}
            </div>
          )}
        </div>
        <div className="dialog-foot">
          <button type="button" onClick={handleClose} data-autofocus>
            {getMessage('DLG_BTN_CANCEL')}
          </button>
          {Array.isArray(sharing) && sharing.length > 0 && (
            <button type="button" onClick={() => remove(false)}>
              {getMessage('removeKeepFiles')}
            </button>
          )}
          <button type="submit" className="danger" disabled={sharing === 'reading'}>
            {getMessage('ML_REMOVE')}
          </button>
        </div>
      </form>
    </Dialog>
  );
});

export default RemoveConfirmDialog;
