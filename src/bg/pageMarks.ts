import getLogger from '../tools/getLogger';
import { announceHost, hostMatches } from '../tools/seedTimeRules';

const logger = getLogger('pageMarks');

const SCRIPT_ID = 'markPage';
const FILE = 'markPage.js';

/** An address has no names under it, and a pattern for them is refused */
const isName = (site: string): boolean => /[a-z]/i.test(site.split('.').pop() ?? '');

export const patternsOf = (sites: readonly string[]): string[] =>
  sites.map((site) => (site.includes('.') && isName(site) ? `*://*.${site}/*` : `*://${site}/*`));

const call = <T>(run: (done: (result: T) => void) => unknown): Promise<T> =>
  new Promise((resolve, reject) => {
    run((result) => {
      const err = chrome.runtime.lastError;
      if (err) reject(new Error(err.message));
      else resolve(result);
    });
  });

let work: Promise<void> = Promise.resolve();

/** The script that marks torrents runs on these sites and nowhere else */
export default function updatePageMarks(sites: readonly string[]): Promise<void> {
  const matches = patternsOf(sites);
  work = work
    .then(async () => {
      const ids = { ids: [SCRIPT_ID] };
      const [registered] = await call<chrome.scripting.RegisteredContentScript[]>((done) =>
        chrome.scripting.getRegisteredContentScripts(ids, done)
      );
      if ([...(registered?.matches ?? [])].sort().join() === [...matches].sort().join()) return;
      if (registered) {
        await call<void>((done) => chrome.scripting.unregisterContentScripts(ids, done));
      }
      if (!matches.length) return;
      await call<void>((done) =>
        chrome.scripting.registerContentScripts(
          [{ id: SCRIPT_ID, js: [FILE], matches, runAt: 'document_idle' }],
          done
        )
      );
      // The pages open already
      const tabs = await call<chrome.tabs.Tab[]>((done) =>
        chrome.tabs.query({ url: matches, discarded: false }, done)
      );
      for (const { id } of tabs) {
        if (id === undefined) continue;
        chrome.scripting.executeScript(
          { target: { tabId: id }, files: [FILE] },
          () => void chrome.runtime.lastError
        );
      }
    })
    .catch((err) => {
      logger.error('updatePageMarks error', err);
    });
  return work;
}

/** Whether a page may ask which of its torrents are here */
export function isMarkedPage(url: string | undefined, sites: readonly string[]): boolean {
  const host = url ? announceHost(url) : null;
  return host !== null && sites.some((site) => hostMatches(host, site));
}
