import React, { useState } from 'react';
import { observer } from 'mobx-react';
import Dialog from './Dialog';
import TrackersTab from './overview/TrackersTab';
import SharedTab from './overview/SharedTab';
import CleanupTab from './overview/CleanupTab';
import { useDialogClose } from '../../hooks/useDialogClose';
import { getMessage } from '../../tools/i18n';

interface OverviewDialogProps {
  dialogStore: { close: () => void };
}

const TABS = [
  ['trackers', 'DT_TAB_TRACKERS'],
  ['shared', 'sharedTab'],
  ['cleanup', 'cleanup'],
] as const;

/** All the torrents seen together: by tracker, by the files they share, and what can go */
const OverviewDialog = observer(({ dialogStore }: OverviewDialogProps) => {
  const handleClose = useDialogClose(dialogStore);
  const [tab, setTab] = useState<(typeof TABS)[number][0]>('trackers');

  return (
    <Dialog onClose={handleClose} title={getMessage('overview')} className="large">
      <div className="dialog-tabs" role="tablist">
        {TABS.map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            className={tab === id ? 'active' : undefined}
            onClick={() => setTab(id)}
          >
            {getMessage(label)}
          </button>
        ))}
      </div>
      {tab === 'trackers' && <TrackersTab onLeave={handleClose} />}
      {tab === 'shared' && <SharedTab />}
      {tab === 'cleanup' && <CleanupTab />}
    </Dialog>
  );
});

export default OverviewDialog;
