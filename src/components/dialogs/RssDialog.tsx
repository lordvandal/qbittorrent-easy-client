import React, { useCallback, useEffect, useState, type FormEvent } from 'react';
import { observer } from 'mobx-react';
import Dialog from './Dialog';
import RssRuleForm from './RssRuleForm';
import useRootStore from '../../hooks/useRootStore';
import { useDialogClose } from '../../hooks/useDialogClose';
import qbRequest from '../../tools/qbRequest';
import ruleWords from '../../tools/ruleWords';
import stripBidiControls from '../../tools/stripBidiControls';
import { getLocale, getMessage } from '../../tools/i18n';
import type { RssArticle, RssFeed, RssRule, RssState } from '../../types/qbRequest';

/** While a feed is being fetched, and otherwise */
const BUSY_DELAY = 2000;
const IDLE_DELAY = 30_000;

const NEW_RULE: RssRule = {
  enabled: true,
  mustContain: '',
  mustNotContain: '',
  useRegex: false,
  episodeFilter: '',
  smartFilter: false,
  affectedFeeds: [],
  category: '',
  tags: [],
};

interface RssDialogProps {
  dialogStore: { close: () => void };
}

interface EditedRule {
  /** Undefined for a new one */
  previousName?: string;
  name: string;
  rule: RssRule;
}

const isWebPage = (url: string): boolean => /^https?:\/\//i.test(url);

/** qBittorrent's RSS reader: its feeds, their articles and the download rules */
const RssDialog = observer(({ dialogStore }: RssDialogProps) => {
  const rootStore = useRootStore();
  const handleClose = useDialogClose(dialogStore);
  const [state, setState] = useState<RssState | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<'feeds' | 'rules'>('feeds');
  const [path, setPath] = useState<string | null>(null);
  const [address, setAddress] = useState('');
  const [edited, setEdited] = useState<EditedRule | null>(null);
  /** What a second press removes: a feed's path or a rule's name */
  const [removing, setRemoving] = useState<string | null>(null);

  const read = useCallback(
    () =>
      qbRequest('rssRead', {}).then(setState, (err: Error) => {
        setError(err.message);
      }),
    []
  );

  const loading = state?.feeds.some((feed) => feed.loading) ?? false;
  useEffect(() => {
    void read();
  }, [read]);
  useEffect(() => {
    const timer = setInterval(read, loading ? BUSY_DELAY : IDLE_DELAY);
    return () => clearInterval(timer);
  }, [read, loading]);

  const act = async (request: () => Promise<unknown>): Promise<boolean> => {
    setBusy(true);
    setError('');
    setRemoving(null);
    try {
      await request();
      await read();
      return true;
    } catch (err) {
      setError((err as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  };

  const feeds = state?.feeds ?? [];
  const feed: RssFeed | undefined = feeds.find((other) => other.path === path) ?? feeds[0];
  const categories = (rootStore?.client?.settings?.categories ?? []).map(({ name }) => name);

  const addFeed = async (e: FormEvent) => {
    e.preventDefault();
    const url = address.trim();
    if (url && (await act(() => qbRequest('rssAddFeed', { url })))) {
      setAddress('');
      setPath(url);
    }
  };

  const open = (article: RssArticle) => {
    rootStore?.createDialog({
      type: 'putUrl',
      url: article.torrentUrl,
      pageUrl: isWebPage(article.link) ? article.link : (feed?.url ?? ''),
    });
    if (feed && !article.read) {
      void act(() => qbRequest('rssMarkRead', { path: feed.path, articleId: article.id }));
    }
  };

  const editRule = (next: EditedRule) => {
    setTab('rules');
    setRemoving(null);
    setEdited(next);
  };

  const unread = (other: RssFeed) => other.articles.filter((article) => !article.read).length;

  const removeButton = (key: string, name: string, remove: () => Promise<unknown>) =>
    removing === key ? (
      <button type="button" className="danger" disabled={busy} onClick={() => act(remove)}>
        {getMessage('confirmRemove')}
      </button>
    ) : (
      <button
        type="button"
        disabled={busy}
        aria-label={`${getMessage('ML_REMOVE')}: ${name}`}
        onClick={() => setRemoving(key)}
      >
        {getMessage('ML_REMOVE')}
      </button>
    );

  /** A switch of qBittorrent without which nothing here happens */
  const offNotice = (key: 'reading' | 'downloading', label: string) =>
    state &&
    !state[key] && (
      <p className="rss-off" role="alert">
        <label className="dialog-check">
          <input
            type="checkbox"
            checked={false}
            disabled={busy}
            onChange={() => act(() => qbRequest('rssSwitch', { key, on: true }))}
          />
          <span>{getMessage(label)}</span>
        </label>
      </p>
    );

  return (
    <Dialog onClose={handleClose} title="RSS" className="large">
      <div className="dialog-tabs" role="tablist">
        {(
          [
            ['feeds', 'rssFeeds'],
            ['rules', 'rssRules'],
          ] as const
        ).map(([id, label]) => (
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
      <div className="dialog-main rss-dialog">
        {error && (
          <p role="alert" className="problem">
            {error}
          </p>
        )}
        {!state && !error && <p>{getMessage('loading')}</p>}
        {offNotice('reading', 'rssEnableReading')}
        {tab === 'rules' && offNotice('downloading', 'rssEnableDownloading')}

        {state && tab === 'feeds' && (
          <>
            <form className="search-bar" onSubmit={addFeed}>
              <input
                type="url"
                aria-label={getMessage('rssFeedUrl')}
                placeholder={getMessage('rssFeedUrl')}
                required
                value={address}
                onChange={(e) => setAddress(e.target.value)}
              />
              <button type="submit" className="primary" disabled={busy}>
                {getMessage('add')}
              </button>
            </form>
            {feed && (
              <div className="rss-feeds">
                <ul className="rss-list">
                  {feeds.map((other) => (
                    <li key={other.path}>
                      <button
                        type="button"
                        aria-pressed={other === feed}
                        title={other.url}
                        onClick={() => {
                          setPath(other.path);
                          setRemoving(null);
                        }}
                      >
                        <span>
                          {other.failed && '⚠ '}
                          {other.title}
                        </span>
                        <span className="count">{other.loading ? '…' : unread(other)}</span>
                      </button>
                    </li>
                  ))}
                </ul>
                <div className="rss-articles">
                  <div className="rss-actions">
                    <button
                      type="button"
                      disabled={busy || feed.loading}
                      onClick={() => act(() => qbRequest('rssRefresh', { path: feed.path }))}
                    >
                      {getMessage('refresh')}
                    </button>
                    <button
                      type="button"
                      disabled={busy || !unread(feed)}
                      onClick={() => act(() => qbRequest('rssMarkRead', { path: feed.path }))}
                    >
                      {getMessage('rssMarkRead')}
                    </button>
                    {removeButton(feed.path, feed.title, () =>
                      qbRequest('rssRemoveFeed', { path: feed.path })
                    )}
                  </div>
                  <ul>
                    {feed.articles.map((article) => {
                      const title = stripBidiControls(article.title);
                      return (
                        <li key={article.id} className={article.read ? 'read' : undefined}>
                          <span className="rss-title" title={title}>
                            {isWebPage(article.link) ? (
                              <a href={article.link} target="_blank" rel="noopener noreferrer">
                                {title}
                              </a>
                            ) : (
                              title
                            )}
                            {article.date > 0 && (
                              <small>
                                {new Date(article.date * 1000).toLocaleString(getLocale())}
                              </small>
                            )}
                          </span>
                          {article.torrentUrl && (
                            <button
                              type="button"
                              aria-label={`${getMessage('add')}: ${title}`}
                              onClick={() => open(article)}
                            >
                              {getMessage('add')}
                            </button>
                          )}
                          <button
                            type="button"
                            aria-label={`${getMessage('rssMakeRule')}: ${title}`}
                            onClick={() => {
                              const words = ruleWords(article.title);
                              editRule({
                                name: words,
                                rule: {
                                  ...NEW_RULE,
                                  mustContain: words,
                                  affectedFeeds: [feed.url],
                                },
                              });
                            }}
                          >
                            {getMessage('rssMakeRule')}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              </div>
            )}
          </>
        )}

        {state && tab === 'rules' && edited && (
          <RssRuleForm
            key={`${edited.previousName} ${edited.name}`}
            name={edited.name}
            rule={edited.rule}
            feeds={feeds}
            categories={categories}
            busy={busy}
            onCancel={() => setEdited(null)}
            onSave={async (name, rule) => {
              const { previousName } = edited;
              if (previousName === undefined && state.rules[name]) {
                setError(getMessage('rssRuleExists'));
                return;
              }
              if (await act(() => qbRequest('rssSaveRule', { name, rule, previousName }))) {
                setEdited(null);
              }
            }}
          />
        )}
        {state && tab === 'rules' && !edited && (
          <>
            <ul className="rss-rules">
              {Object.entries(state.rules).map(([name, rule]) => (
                <li key={name}>
                  <label className="dialog-check">
                    <input
                      type="checkbox"
                      checked={rule.enabled}
                      disabled={busy}
                      onChange={(e) =>
                        act(() =>
                          qbRequest('rssSaveRule', {
                            name,
                            rule: { ...rule, enabled: e.target.checked },
                          })
                        )
                      }
                    />
                    <span>{name}</span>
                  </label>
                  <button
                    type="button"
                    aria-label={`${getMessage('ruleEdit')}: ${name}`}
                    onClick={() => editRule({ previousName: name, name, rule })}
                  >
                    {getMessage('ruleEdit')}
                  </button>
                  {removeButton(name, name, () => qbRequest('rssRemoveRule', { name }))}
                </li>
              ))}
            </ul>
            {Object.keys(state.rules).length === 0 && <p>{getMessage('seedTimeNone')}</p>}
            <div>
              <button
                type="button"
                className="dialog-button"
                onClick={() => editRule({ name: '', rule: NEW_RULE })}
              >
                {getMessage('rssNewRule')}
              </button>
            </div>
          </>
        )}
      </div>
    </Dialog>
  );
});

export default RssDialog;
