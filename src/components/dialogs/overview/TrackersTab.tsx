import React, { useState, type FormEvent } from 'react';
import { observer } from 'mobx-react';
import useRootStore from '../../../hooks/useRootStore';
import qbRequest from '../../../tools/qbRequest';
import trackerTotals, {
  commonStart,
  ratioOf,
  type TrackerTotal,
} from '../../../tools/trackerTotals';
import { formatBytes } from '../../../tools/format';
import { getMessage } from '../../../tools/i18n';
import { TRACKER_PREFIX } from '../../../stores/TorrentListStore';
import ratioText from './ratioText';

const COLUMNS: [id: string, title: string, value: (total: TrackerTotal) => string | number][] = [
  ['host', 'OV_COL_NAME', ({ host }) => host],
  ['torrents', 'torrentsCount', ({ torrents }) => torrents],
  ['size', 'OV_COL_SIZE', ({ size }) => size],
  ['uploaded', 'OV_COL_UPPED', ({ uploaded }) => uploaded],
  ['ratio', 'OV_COL_SHARED', ratioOf],
];

interface Replacing {
  host: string;
  find: string;
  replacement: string;
}

/** What the torrents of each tracker add up to, and a new address for all of them */
const TrackersTab = observer(({ onLeave }: { onLeave: () => void }) => {
  const rootStore = useRootStore();
  const client = rootStore?.client;
  const [sort, setSort] = useState({ by: 'uploaded', down: true });
  const [form, setForm] = useState<Replacing | null>(null);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState('');
  const [error, setError] = useState('');

  const valueOf = COLUMNS.find(([id]) => id === sort.by)?.[2] ?? ratioOf;
  const totals = trackerTotals(client?.torrents.values() ?? []).sort((a, b) => {
    const [x, y] = [valueOf(a), valueOf(b)];
    const order =
      typeof x === 'string' ? x.localeCompare(String(y)) : x === y ? 0 : x < Number(y) ? -1 : 1;
    return (sort.down ? -order : order) || a.host.localeCompare(b.host);
  });

  const show = (host: string) => {
    void rootStore?.config?.setFilters([{ label: TRACKER_PREFIX + host, custom: true }]);
    onLeave();
  };

  const act = async (work: () => Promise<void>) => {
    setBusy(true);
    setError('');
    setSaid('');
    try {
      await work();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const edit = (host: string) =>
    act(async () => {
      const urls = await qbRequest('trackerUrls', { host });
      const find = commonStart(urls.map(({ url }) => url));
      setForm({ host, find, replacement: find });
    });

  const replace = (e: FormEvent) => {
    e.preventDefault();
    if (!form) return;
    void act(async () => {
      const { host } = form;
      const answer = await qbRequest('replaceTracker', {
        host,
        find: form.find.trim(),
        replacement: form.replacement.trim(),
      });
      setSaid(getMessage('trackerReplaced', String(answer.changed)));
      if (answer.failed) {
        setError(`${getMessage('OV_FL_ERROR')}: ${answer.failed}. ${answer.error ?? ''}`);
      } else {
        setForm(null);
      }
      await client?.updateTorrentList(true);
    });
  };

  return (
    <div className="dialog-main overview">
      {error && (
        <p role="alert" className="problem">
          {error}
        </p>
      )}
      {said && <p role="status">{said}</p>}
      <div className="search-results">
        <table>
          <thead>
            <tr>
              {COLUMNS.map(([id, title]) => (
                <th
                  key={id}
                  className={id === 'host' ? 'name' : 'number'}
                  aria-sort={sort.by !== id ? undefined : sort.down ? 'descending' : 'ascending'}
                >
                  <button
                    type="button"
                    onClick={() =>
                      setSort({ by: id, down: sort.by === id ? !sort.down : id !== 'host' })
                    }
                  >
                    {getMessage(title)}
                    {sort.by === id && (sort.down ? ' ↓' : ' ↑')}
                  </button>
                </th>
              ))}
              <th />
            </tr>
          </thead>
          <tbody>
            {totals.map((total) => {
              const { host, torrents, problems, size, uploaded } = total;
              return (
                <tr key={host}>
                  <td className="name">
                    <button type="button" className="link" title={host} onClick={() => show(host)}>
                      {host}
                    </button>
                    {problems > 0 && (
                      <span className="problem" title={getMessage('OV_CAT_TRACKER')}>
                        {' '}
                        ⚠ {problems}
                      </span>
                    )}
                  </td>
                  <td className="number">{torrents}</td>
                  <td className="number">{formatBytes(size)}</td>
                  <td className="number">{formatBytes(uploaded)}</td>
                  <td className="number">{ratioText(ratioOf(total))}</td>
                  <td>
                    <button
                      type="button"
                      className="dialog-button"
                      disabled={busy}
                      aria-label={`${getMessage('trackerReplace')}: ${host}`}
                      onClick={() => edit(host)}
                    >
                      {getMessage('trackerReplace')}
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {totals.length === 0 && <p>{getMessage('seedTimeNone')}</p>}
      {form && (
        <form className="tracker-form" onSubmit={replace} aria-label={form.host}>
          <label className="dialog-field">
            <span>{getMessage('trackerFind')}</span>
            <input
              type="text"
              required
              value={form.find}
              onChange={(e) => setForm({ ...form, find: e.target.value })}
            />
          </label>
          <label className="dialog-field">
            <span>{getMessage('trackerReplacement')}</span>
            <input
              type="text"
              required
              value={form.replacement}
              onChange={(e) => setForm({ ...form, replacement: e.target.value })}
            />
          </label>
          <div className="buttons">
            <button type="button" className="dialog-button" onClick={() => setForm(null)}>
              {getMessage('DLG_BTN_CANCEL')}
            </button>
            <button
              type="submit"
              className="dialog-button"
              disabled={busy || form.find.trim() === form.replacement.trim()}
            >
              {getMessage('trackerReplace')}
            </button>
          </div>
        </form>
      )}
    </div>
  );
});

export default TrackersTab;
