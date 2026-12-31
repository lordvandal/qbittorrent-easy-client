import React, { useState } from 'react';
import { observer } from 'mobx-react';
import useRootStore from '../../../hooks/useRootStore';
import isLeftover, { type CleanupRules } from '../../../tools/cleanupRules';
import stripBidiControls from '../../../tools/stripBidiControls';
import { formatBytes } from '../../../tools/format';
import { getLocale, getMessage } from '../../../tools/i18n';
import type { ITorrentStore } from '../../../stores/TorrentStore';

/** Nothing typed, or no number: the rule is left out */
function numberOf(text: string): number | null {
  const value = Number(text.trim().replace(',', '.'));
  return text.trim() && Number.isFinite(value) && value >= 0 ? value : null;
}

/** Finds what can go. It only ever proposes: each one is ticked, then confirmed */
const CleanupTab = observer(() => {
  const rootStore = useRootStore();
  const [unregistered, setUnregistered] = useState(true);
  const [ratio, setRatio] = useState('');
  const [days, setDays] = useState('');
  const [chosen, setChosen] = useState<ReadonlySet<number>>(new Set());

  const rules: CleanupRules = { unregistered, ratio: numberOf(ratio), days: numberOf(days) };
  const now = Math.trunc(Date.now() / 1000);
  const found = Array.from(rootStore?.client?.torrents.values() ?? [])
    .map((torrent) => torrent as ITorrentStore)
    .filter((torrent) => isLeftover(torrent, rules, now))
    .sort((a, b) => b.size - a.size);
  // What a changed rule leaves out is not removed with the rest
  const ticked = found.filter(({ id }) => chosen.has(id));

  const choose = (torrents: ITorrentStore[], on: boolean) => {
    const next = new Set(chosen);
    for (const { id } of torrents) {
      if (on) next.add(id);
      else next.delete(id);
    }
    setChosen(next);
  };

  const remove = (deleteData: boolean) =>
    rootStore?.createDialog({
      type: 'removeConfirm',
      torrentIds: ticked.map(({ id }) => id),
      deleteData,
    });

  return (
    <>
      <div className="dialog-main overview">
        <p className="hint">{getMessage('cleanupHint')}</p>
        <div className="cleanup-rules">
          <label className="dialog-check">
            <input
              type="checkbox"
              checked={unregistered}
              onChange={(e) => setUnregistered(e.target.checked)}
            />
            <span>{getMessage('OV_CAT_UNREGISTERED')}</span>
          </label>
          <label className="dialog-field">
            <span>{getMessage('cleanupRatio')}</span>
            <input
              type="text"
              inputMode="decimal"
              value={ratio}
              onChange={(e) => setRatio(e.target.value)}
            />
          </label>
          <label className="dialog-field">
            <span>{getMessage('cleanupDays')}</span>
            <input
              type="text"
              inputMode="numeric"
              value={days}
              onChange={(e) => setDays(e.target.value)}
            />
          </label>
        </div>
        <div className="file-picker page-links">
          <label className="file-picker-all">
            <input
              type="checkbox"
              checked={found.length > 0 && ticked.length === found.length}
              disabled={!found.length}
              ref={(input) => {
                if (input) input.indeterminate = ticked.length > 0 && ticked.length < found.length;
              }}
              onChange={(e) => choose(found, e.target.checked)}
            />
            <span>{getMessage('selectedCount', `${ticked.length} / ${found.length}`)}</span>
            <span className="size">
              {formatBytes(ticked.reduce((sum, { size }) => sum + size, 0))}
            </span>
          </label>
          <ul className="cleanup-list">
            {found.map((torrent) => {
              const name = stripBidiControls(torrent.name);
              return (
                <li key={torrent.id}>
                  <label>
                    <input
                      type="checkbox"
                      checked={chosen.has(torrent.id)}
                      onChange={(e) => choose([torrent], e.target.checked)}
                    />
                    <span title={`${name}\n${torrent.trackerHosts.join(', ')}`}>{name}</span>
                    {torrent.trackerIssue === 'unregistered' && (
                      <span className="size problem">{getMessage('OV_CAT_UNREGISTERED')}</span>
                    )}
                    <span className="size" title={getMessage('OV_COL_SHARED')}>
                      {torrent.sharedStr}
                    </span>
                    <span className="size" title={getMessage('OV_COL_DATE_COMPLETED')}>
                      {torrent.completedTime > 0 &&
                        new Date(torrent.completedTime * 1000).toLocaleDateString(getLocale())}
                    </span>
                    <span className="size">{formatBytes(torrent.size)}</span>
                  </label>
                </li>
              );
            })}
          </ul>
        </div>
      </div>
      <div className="dialog-foot">
        <button type="button" disabled={!ticked.length} onClick={() => remove(false)}>
          {getMessage('ML_REMOVE')}
        </button>
        <button
          type="button"
          className="danger"
          disabled={!ticked.length}
          onClick={() => remove(true)}
        >
          {getMessage('ML_DELETE_DATATORRENT')}
        </button>
      </div>
    </>
  );
});

export default CleanupTab;
