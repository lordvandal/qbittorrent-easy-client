import React, { useCallback, useEffect, useState } from 'react';
import { observer } from 'mobx-react';
import useRootStore from '../../../hooks/useRootStore';
import qbRequest from '../../../tools/qbRequest';
import stripBidiControls from '../../../tools/stripBidiControls';
import { formatBytes } from '../../../tools/format';
import { getMessage } from '../../../tools/i18n';
import type { FileGroup } from '../../../types/qbRequest';
import type { ITorrentStore } from '../../../stores/TorrentStore';

/** A long list is drawn a part at a time */
const STEP = 100;

/** Torrents that seed the same files, with what those really take */
const SharedTab = observer(() => {
  const rootStore = useRootStore();
  const client = rootStore?.client;
  const [groups, setGroups] = useState<FileGroup[] | null>(null);
  const [error, setError] = useState('');
  const [limit, setLimit] = useState(STEP);

  const read = useCallback(
    () => qbRequest('fileGroups', {}).then(setGroups, (err: Error) => setError(err.message)),
    []
  );
  // Read again when a torrent comes or goes
  const count = client?.torrents.size ?? 0;
  useEffect(() => {
    void read();
  }, [read, count]);

  const byHash = new Map<string, ITorrentStore>();
  for (const torrent of client?.torrents.values() ?? []) {
    if (torrent.hashString) byHash.set(torrent.hashString.toLowerCase(), torrent as ITorrentStore);
  }
  const shown = (groups ?? [])
    .map(({ hashes, used }) => ({
      used,
      torrents: hashes.flatMap((hash) => byHash.get(hash.toLowerCase()) ?? []),
    }))
    .filter(({ torrents }) => torrents.length > 1);
  const used = shown.reduce((sum, group) => sum + group.used, 0);
  const listed = shown.reduce(
    (sum, { torrents }) => sum + torrents.reduce((all, { size }) => all + size, 0),
    0
  );

  const remove = (torrents: ITorrentStore[]) =>
    rootStore?.createDialog({
      type: 'removeConfirm',
      torrentIds: torrents.map(({ id }) => id),
      deleteData: true,
    });

  return (
    <div className="dialog-main overview">
      {error && (
        <p role="alert" className="problem">
          {error}
        </p>
      )}
      {!groups && !error && <p>{getMessage('loading')}</p>}
      {groups && shown.length === 0 && <p>{getMessage('sharedNone')}</p>}
      {shown.length > 0 && (
        <p role="status">{getMessage('sharedSpace', [formatBytes(used), formatBytes(listed)])}</p>
      )}
      <ul className="file-groups">
        {shown.slice(0, limit).map(({ torrents, used: size }) => (
          <li key={torrents.map(({ hashString }) => hashString).join()}>
            <div className="head">
              <strong title={stripBidiControls(torrents[0].name)}>
                {stripBidiControls(torrents[0].name)}
              </strong>
              <span>{formatBytes(size)}</span>
              <button
                type="button"
                className="dialog-button"
                aria-label={`${getMessage('removeDataMany')} ${stripBidiControls(torrents[0].name)}`}
                onClick={() => remove(torrents)}
              >
                {getMessage('ML_DELETE_DATATORRENT')}
              </button>
            </div>
            <ul>
              {torrents.map((torrent) => (
                <li key={torrent.id}>
                  <button
                    type="button"
                    className="link"
                    title={stripBidiControls(torrent.name)}
                    onClick={() =>
                      rootStore?.createDialog({ type: 'torrentDetails', torrentId: torrent.id })
                    }
                  >
                    {torrent.trackerHosts.join(', ') || getMessage('noTracker')}
                  </button>
                  <span>{torrent.stateText}</span>
                  <span>
                    {getMessage('OV_COL_UPPED')}: {torrent.uploadedStr}
                  </span>
                  <span>
                    {getMessage('OV_COL_SHARED')}: {torrent.sharedStr}
                  </span>
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
      {shown.length > limit && (
        <button type="button" className="dialog-button" onClick={() => setLimit(limit + STEP)}>
          {getMessage('andMore', String(shown.length - limit))}
        </button>
      )}
    </div>
  );
});

export default SharedTab;
