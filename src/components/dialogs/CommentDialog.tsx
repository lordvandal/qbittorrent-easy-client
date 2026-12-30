import React, { useEffect, useState, type FormEvent } from 'react';
import { observer } from 'mobx-react';
import Dialog from './Dialog';
import DialogSubject from './DialogSubject';
import { useDialogClose } from '../../hooks/useDialogClose';
import useCapturedTorrentIds from '../../hooks/useCapturedTorrentIds';
import useRootStore from '../../hooks/useRootStore';
import qbRequest from '../../tools/qbRequest';
import { getMessage } from '../../tools/i18n';

interface CommentDialogProps {
  dialogStore: { close: () => void; torrentIds: number[] };
}

const CommentDialog = observer(({ dialogStore }: CommentDialogProps) => {
  const client = useRootStore()?.client;
  const handleClose = useDialogClose(dialogStore);
  const [id] = useCapturedTorrentIds(dialogStore.torrentIds);
  // Null until it has been read: a comment nobody saw must not be replaced
  const [comment, setComment] = useState<string | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    client?.getTorrentDetails(id as number).then(
      (details) => setComment(details.comment),
      (err: Error) => setError(err.message)
    );
  }, [client, id]);

  const save = (e: FormEvent) => {
    e.preventDefault();
    if (comment === null) return;
    qbRequest('setComment', { id, comment }).then(
      () => dialogStore.close(),
      (err: Error) => setError(err.message)
    );
  };

  return (
    <Dialog onClose={handleClose} title={getMessage('DT_COMMENT')}>
      <form onSubmit={save}>
        <div className="dialog-main">
          <DialogSubject torrentIds={dialogStore.torrentIds} />
          <textarea
            className="dialog-text"
            aria-label={getMessage('DT_COMMENT')}
            rows={5}
            disabled={comment === null}
            value={comment ?? ''}
            onChange={(e) => setComment(e.target.value)}
          />
          {error && (
            <p role="alert" className="problem">
              {error}
            </p>
          )}
        </div>
        <div className="dialog-foot">
          <button type="button" onClick={handleClose}>
            {getMessage('DLG_BTN_CANCEL')}
          </button>
          <button type="submit" className="primary" disabled={comment === null}>
            {getMessage('save')}
          </button>
        </div>
      </form>
    </Dialog>
  );
});

export default CommentDialog;
