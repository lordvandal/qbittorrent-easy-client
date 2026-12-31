import React, { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { observer } from 'mobx-react';
import Dialog from './Dialog';
import SearchPlugins from './SearchPlugins';
import useRootStore from '../../hooks/useRootStore';
import { useDialogClose } from '../../hooks/useDialogClose';
import { formatBytes } from '../../tools/format';
import { magnetFromUrl } from '../../tools/magnet';
import qbRequest from '../../tools/qbRequest';
import searchNormalize from '../../tools/searchNormalize';
import stripBidiControls from '../../tools/stripBidiControls';
import { getMessage } from '../../tools/i18n';
import type { SearchPlugin, SearchResult } from '../../types/qbRequest';

const POLL_DELAY = 1000;
/** Rows drawn: past that the filter is what finds a torrent */
const MAX_SHOWN = 300;

const COLUMNS: { key: SortKey; label: string; numeric?: boolean }[] = [
  { key: 'name', label: 'OV_COL_NAME' },
  { key: 'size', label: 'OV_COL_SIZE', numeric: true },
  { key: 'seeds', label: 'OV_COL_SEEDS', numeric: true },
  { key: 'leeches', label: 'searchLeeches', numeric: true },
  { key: 'engine', label: 'searchEngine' },
];
type SortKey = 'name' | 'size' | 'seeds' | 'leeches' | 'engine';

const known = (count: number): string => (count >= 0 ? String(count) : '?');
/** An engine is a program from somewhere: only a web page is opened */
const isWebPage = (url: string): boolean => /^https?:\/\//i.test(url);

interface SearchDialogProps {
  dialogStore: { close: () => void; query: string };
}

/** qBittorrent's own search, through the plugins installed on the server */
const SearchDialog = observer(({ dialogStore }: SearchDialogProps) => {
  const rootStore = useRootStore();
  const handleClose = useDialogClose(dialogStore);
  const [plugins, setPlugins] = useState<SearchPlugin[] | null>(null);
  const [pattern, setPattern] = useState(dialogStore.query);
  const [category, setCategory] = useState('all');
  const [engine, setEngine] = useState('enabled');
  const [results, setResults] = useState<SearchResult[]>([]);
  const [state, setState] = useState<'idle' | 'running' | 'done'>('idle');
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('');
  const [sort, setSort] = useState<{ by: SortKey; down: boolean }>({ by: 'seeds', down: true });
  // The search at work on the server; another one, or a closed window, ends it
  const job = useRef<{ id: number | null; over: boolean } | null>(null);

  const stop = useCallback(() => {
    const current = job.current;
    if (!current || current.over) return;
    current.over = true;
    if (current.id !== null) qbRequest('searchStop', { id: current.id }).catch(() => {});
  }, []);
  useEffect(() => stop, [stop]);

  const readPlugins = useCallback(
    () =>
      qbRequest('searchPlugins', {}).then(
        (list) => {
          setPlugins(list);
          return list;
        },
        (err: Error) => {
          setError(err.message);
          return [];
        }
      ),
    []
  );

  const search = useCallback(
    async (words: string) => {
      stop();
      const current: { id: number | null; over: boolean } = { id: null, over: false };
      job.current = current;
      setResults([]);
      setError('');
      setState('running');
      try {
        const id = await qbRequest('searchStart', { pattern: words, category, plugins: engine });
        current.id = id;
        // Closed while it was starting
        if (current.over) {
          await qbRequest('searchStop', { id });
          return;
        }
        for (let offset = 0; ;) {
          const page = await qbRequest('searchResults', { id, offset });
          if (current.over) return;
          offset += page.results.length;
          if (page.results.length) setResults((list) => [...list, ...page.results]);
          if (!page.running && offset >= page.total) break;
          if (offset >= page.total) {
            await new Promise((resolve) => setTimeout(resolve, POLL_DELAY));
            if (current.over) return;
          }
        }
        stop();
      } catch (err) {
        if (current.over) return;
        setError((err as Error).message);
        stop();
      }
      setState('done');
    },
    [stop, category, engine]
  );

  // Opened with words selected on a page: searched for at once
  const first = useRef(dialogStore.query);
  useEffect(() => {
    void readPlugins().then((list) => {
      const words = first.current;
      first.current = '';
      if (words && list.some((plugin) => plugin.enabled)) void search(words);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const shown = useMemo(() => {
    const words = searchNormalize(filter).split(/\s+/).filter(Boolean);
    const { by, down } = sort;
    return results
      .filter(({ name }) => {
        const text = searchNormalize(name);
        return words.every((word) => text.includes(word));
      })
      .sort((a, b) => {
        const [x, y] = [a[by], b[by]];
        const order =
          typeof x === 'number' && typeof y === 'number'
            ? x - y
            : String(x).localeCompare(String(y));
        return down ? -order : order;
      });
  }, [results, filter, sort]);

  const categories = useMemo(() => {
    const all = new Map<string, string>();
    for (const plugin of plugins ?? []) {
      if (engine !== 'all' && engine !== 'enabled' && plugin.name !== engine) continue;
      for (const { id, name } of plugin.categories) all.set(id, name);
    }
    all.delete('all');
    return [...all];
  }, [plugins, engine]);

  const add = (result: SearchResult) => {
    const magnet = magnetFromUrl(result.url);
    const page = isWebPage(result.page) ? result.page : '';
    rootStore?.createDialog({
      type: 'putUrl',
      url: magnet ?? result.url,
      pageUrl: page,
      downloader: magnet ? '' : result.engine,
      size: Math.max(0, result.size),
    });
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (pattern.trim()) void search(pattern.trim());
  };

  return (
    <Dialog onClose={handleClose} title={getMessage('searchTorrents')} className="large">
      <div className="dialog-main search-dialog">
        <form className="search-bar" onSubmit={submit}>
          <input
            type="search"
            aria-label={getMessage('search')}
            required
            autoFocus
            value={pattern}
            onChange={(e) => setPattern(e.target.value)}
          />
          <select
            aria-label={getMessage('category')}
            value={category}
            onChange={(e) => setCategory(e.target.value)}
          >
            <option value="all">{getMessage('searchAllCategories')}</option>
            {categories.map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
          <select
            aria-label={getMessage('searchEngine')}
            value={engine}
            onChange={(e) => {
              setEngine(e.target.value);
              // Another engine may not have the category
              setCategory('all');
            }}
          >
            <option value="enabled">{getMessage('searchOnlyEnabled')}</option>
            <option value="all">{getMessage('searchAllPlugins')}</option>
            {plugins?.map((plugin) => (
              <option key={plugin.name} value={plugin.name}>
                {plugin.title}
              </option>
            ))}
          </select>
          {state === 'running' ? (
            <button
              type="button"
              onClick={() => {
                stop();
                setState('done');
              }}
            >
              {getMessage('searchStop')}
            </button>
          ) : (
            <button type="submit" className="primary" disabled={!plugins?.length}>
              {getMessage('search')}
            </button>
          )}
        </form>
        {error && (
          <p role="alert" className="problem">
            {error}
          </p>
        )}
        {plugins && (
          <SearchPlugins plugins={plugins} onChange={readPlugins} open={plugins.length === 0} />
        )}
        {(state !== 'idle' || results.length > 0) && (
          <div className="search-found">
            <span role="status">
              {state === 'running'
                ? `${getMessage('searchSearching')} ${results.length || ''}`
                : results.length
                  ? getMessage('searchFound', String(results.length))
                  : !error && getMessage('searchNothing')}
            </span>
            {results.length > 0 && (
              <input
                type="search"
                aria-label={getMessage('filterNames')}
                placeholder={getMessage('filterNames')}
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              />
            )}
          </div>
        )}
        {shown.length > 0 && (
          <div className="search-results">
            <table>
              <thead>
                <tr>
                  {COLUMNS.map(({ key, label, numeric }) => (
                    <th
                      key={key}
                      scope="col"
                      className={numeric ? 'numeric' : undefined}
                      aria-sort={
                        sort.by === key ? (sort.down ? 'descending' : 'ascending') : undefined
                      }
                    >
                      <button
                        type="button"
                        onClick={() =>
                          setSort({ by: key, down: sort.by === key ? !sort.down : !!numeric })
                        }
                      >
                        {getMessage(label)}
                        {sort.by === key && (sort.down ? ' ▾' : ' ▴')}
                      </button>
                    </th>
                  ))}
                  <th />
                </tr>
              </thead>
              <tbody>
                {shown.slice(0, MAX_SHOWN).map((result, index) => {
                  const name = stripBidiControls(result.name);
                  return (
                    <tr key={`${result.url} ${index}`}>
                      <td className="name" title={name}>
                        {isWebPage(result.page) ? (
                          <a href={result.page} target="_blank" rel="noopener noreferrer">
                            {name}
                          </a>
                        ) : (
                          name
                        )}
                      </td>
                      <td className="numeric">
                        {result.size > 0 ? formatBytes(result.size) : '?'}
                      </td>
                      <td className="numeric">{known(result.seeds)}</td>
                      <td className="numeric">{known(result.leeches)}</td>
                      <td>{result.engine}</td>
                      <td>
                        <button
                          type="button"
                          aria-label={`${getMessage('add')}: ${name}`}
                          onClick={() => add(result)}
                        >
                          {getMessage('add')}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </Dialog>
  );
});

export default SearchDialog;
