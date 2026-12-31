import React, { useEffect, useMemo, useState, type FormEvent } from 'react';
import { observer } from 'mobx-react';
import Dialog from './Dialog';
import AddOptions, { readAddOptions } from './AddOptions';
import AddRuleNote from './AddRuleNote';
import DirectorySelect, { readDirectoryChoice } from '../DirectorySelect';
import useRootStore from '../../hooks/useRootStore';
import { useDialogClose } from '../../hooks/useDialogClose';
import allFolders from '../../tools/allFolders';
import { readPageLinks, type PageLink, type PageLinks } from '../../tools/pageLinks';
import searchNormalize from '../../tools/searchNormalize';
import stripBidiControls from '../../tools/stripBidiControls';
import { getMessage } from '../../tools/i18n';
import qbRequest from '../../tools/qbRequest';
import { announceHost, hostMatches } from '../../tools/seedTimeRules';
import type { Folder } from '../../types/bg';

/** Added a few at a time: a tracker blocks who asks for fifty files at once */
const AT_ONCE = 3;

interface PageLinksDialogProps {
  dialogStore: { close: () => void; tabId?: number };
}

type Outcome = 'added' | { error: string };

/** Every torrent a page links to, to add the ones ticked */
const PageLinksDialog = observer(({ dialogStore }: PageLinksDialogProps) => {
  const rootStore = useRootStore();
  const config = rootStore?.config;
  const client = rootStore?.client;
  const handleClose = useDialogClose(dialogStore);
  const [page, setPage] = useState<PageLinks | null>(null);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('');
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [outcomes, setOutcomes] = useState<ReadonlyMap<string, Outcome>>(new Map());
  const [adding, setAdding] = useState(false);

  useEffect(() => {
    readPageLinks(dialogStore.tabId).then(setPage, (err: Error) => setError(err.message));
  }, [dialogStore]);

  // The ones that are here already, by their place in the list
  const [owned, setOwned] = useState<ReadonlyMap<string, number>>(new Map());
  useEffect(() => {
    if (!page?.links.length) return;
    const links = page.links.map(({ url, name }) => ({ href: url, text: name }));
    qbRequest('findOwned', { links, pageUrl: page.pageUrl }).then(
      (found) =>
        setOwned(new Map(found.map(({ index, progress }) => [page.links[index].url, progress]))),
      // Without the marks the list is as good
      () => {}
    );
  }, [page]);

  const site = announceHost(page?.pageUrl ?? '')?.replace(/^www\./, '');
  const marked = config?.markSites.find((other) => site && hostMatches(site, other));
  const markSite = (on: boolean) => {
    const others = config?.markSites.filter((other) => other !== marked) ?? [];
    void config?.setOptions({ markSites: on && site ? [...others, site] : others });
  };

  const serverFolders = client?.settings?.serverFolders;
  const folders = useMemo(
    () =>
      allFolders(config?.folders as Folder[] | undefined, serverFolders as Folder[] | undefined),
    [config?.folders, serverFolders]
  );

  const shown = useMemo(() => {
    const words = searchNormalize(filter).split(/\s+/).filter(Boolean);
    return (page?.links ?? []).filter(({ name }) => {
      const text = searchNormalize(name);
      return words.every((word) => text.includes(word));
    });
  }, [page, filter]);

  const choose = (links: PageLink[], on: boolean) => {
    const next = new Set(chosen);
    for (const { url } of links) {
      if (on) next.add(url);
      else next.delete(url);
    }
    setChosen(next);
  };

  const add = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!client || !page || !chosen.size) return;
    const form = e.currentTarget;
    const select = form.elements.namedItem('directory') as HTMLSelectElement | null;
    const choice = select ? readDirectoryChoice(select.value, folders) : null;
    const directory = choice?.kind === 'path' ? choice.path : undefined;
    const options = {
      ...readAddOptions(form),
      pageUrl: page.pageUrl,
      useRules: true,
      quiet: true,
    };
    const queue = page.links.filter(({ url }) => chosen.has(url));
    setAdding(true);
    const work = async () => {
      for (let link = queue.shift(); link; link = queue.shift()) {
        const { url } = link;
        const outcome = await client.sendFiles([url], directory, options).then(
          (): Outcome => 'added',
          (err: Error): Outcome => ({ error: err.message || getMessage('unexpectedError') })
        );
        setOutcomes((known) => new Map(known).set(url, outcome));
        if (outcome === 'added') {
          setChosen((known) => new Set([...known].filter((other) => other !== url)));
        }
      }
    };
    await Promise.all(Array.from({ length: AT_ONCE }, work));
    setAdding(false);
  };

  const picked = shown.filter(({ url }) => chosen.has(url)).length;
  const added = [...outcomes.values()].filter((outcome) => outcome === 'added').length;
  const failed = outcomes.size - added;

  return (
    <Dialog onClose={handleClose} title={getMessage('pageTorrents')} className="large">
      <form onSubmit={add}>
        <div className="dialog-main">
          {error && (
            <p role="alert" className="problem">
              {error}
            </p>
          )}
          {!page && !error && <p>{getMessage('loading')}</p>}
          {page && page.links.length === 0 && <p>{getMessage('pageTorrentsNone')}</p>}
          {page && page.links.length > 0 && (
            <>
              <label className="dialog-field">
                <span>{getMessage('filterNames')}</span>
                <input type="search" value={filter} onChange={(e) => setFilter(e.target.value)} />
              </label>
              <div className="file-picker page-links">
                <label className="file-picker-all">
                  <input
                    type="checkbox"
                    checked={shown.length > 0 && picked === shown.length}
                    ref={(input) => {
                      if (input) input.indeterminate = picked > 0 && picked < shown.length;
                    }}
                    onChange={(e) => choose(shown, e.target.checked)}
                  />
                  <span>
                    {getMessage('selectedCount', `${chosen.size} / ${page.links.length}`)}
                  </span>
                </label>
                <ul>
                  {shown.map((link) => {
                    const outcome = outcomes.get(link.url);
                    const name = stripBidiControls(link.name);
                    return (
                      <li key={link.url}>
                        <label>
                          <input
                            type="checkbox"
                            checked={chosen.has(link.url)}
                            onChange={(e) => choose([link], e.target.checked)}
                          />
                          <span title={`${name}\n${link.url.slice(0, 200)}`}>{name}</span>
                          {outcome === 'added' ? (
                            <span className="size">✓</span>
                          ) : (
                            owned.has(link.url) && (
                              <span className="size owned" title="qBittorrent">
                                ✓ {Math.floor((owned.get(link.url) ?? 0) * 100)}%
                              </span>
                            )
                          )}
                        </label>
                        {outcome && outcome !== 'added' && (
                          <p className="problem">{outcome.error}</p>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
              {site && (
                <label className="dialog-check" title={getMessage('markSitesHint')}>
                  <input
                    type="checkbox"
                    checked={Boolean(marked)}
                    onChange={(e) => markSite(e.target.checked)}
                  />
                  <span>{getMessage('markThisSite', marked ?? site)}</span>
                </label>
              )}
              <AddRuleNote several={(config?.addRules.length ?? 0) > 0} />
              <DirectorySelect
                folders={folders}
                knownDirectories={client?.knownDirectories}
                defaultDirectory={client?.settings?.downloadDir}
              />
              <AddOptions />
            </>
          )}
        </div>
        <div className="dialog-foot">
          <span role="status" className="dialog-status">
            {outcomes.size > 0 && getMessage('pageTorrentsAdded', [String(added), String(failed)])}
          </span>
          <button type="button" onClick={handleClose}>
            {getMessage(outcomes.size ? 'DLG_BTN_CLOSE' : 'DLG_BTN_CANCEL')}
          </button>
          <button type="submit" className="primary" disabled={adding || !chosen.size}>
            {adding ? '…' : getMessage('add')}
          </button>
        </div>
      </form>
    </Dialog>
  );
});

export default PageLinksDialog;
