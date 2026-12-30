import { isDownloadAddress, isTorrentAddress } from './findTorrentInPage';
import { magnetInfo } from './infoHash';
import { findMagnets, magnetFromUrl } from './magnet';

export interface PageLink {
  url: string;
  name: string;
}

export interface PageLinks {
  pageUrl: string;
  title: string;
  links: PageLink[];
}

export interface RawLink {
  href: string;
  text: string;
  /** What the row or item it stands in is about */
  about: string;
  torrentType: boolean;
}

export interface RawPage {
  url: string;
  title: string;
  links: RawLink[];
  /** The page's source, only when it mentions a magnet */
  source: string;
}

/**
 * Runs inside the page, so it is sent there as text: it can use nothing from
 * outside itself, nor any syntax the build turns into a helper.
 */
export function readPage(): RawPage {
  const MAX_LINKS = 5000;
  const MAX_SOURCE = 2 * 1024 * 1024;
  const clean = (text: string | null) => (text || '').replace(/\s+/g, ' ').trim().slice(0, 300);
  const links: RawLink[] = [];
  const anchors = document.links;
  for (let i = 0; i < anchors.length && links.length < MAX_LINKS; i++) {
    const anchor = anchors[i];
    const row = anchor.closest('tr, li, article');
    let about = '';
    if (row) {
      const inside = row.querySelectorAll('a');
      for (let j = 0; j < inside.length && j < 50; j++) {
        const text = clean(inside[j].getAttribute('title') || inside[j].textContent);
        if (text.length > about.length) about = text;
      }
    }
    links.push({
      href: String(anchor.href),
      text: clean(anchor.textContent) || clean(anchor.getAttribute('title')),
      about: about,
      torrentType:
        /bittorrent/i.test(anchor.getAttribute('type') || '') ||
        /\.torrent$/i.test(anchor.getAttribute('download') || ''),
    });
  }
  const source = document.documentElement.outerHTML;
  return {
    url: location.href,
    title: document.title,
    links: links,
    source: /magnet:/i.test(source) ? source.slice(0, MAX_SOURCE) : '',
  };
}

/** "dl", "Download", "[magnet]": a word on a button, not a name */
const saysNothing = (text: string): boolean =>
  text.length < 4 || /^\W*(?:download|magnet|torrent|get|link|dl)\b.{0,12}$/i.test(text);

function fileName(url: string): string {
  try {
    const last = new URL(url).pathname.split('/').pop() ?? '';
    return decodeURIComponent(last) || url;
  } catch {
    return url;
  }
}

/** The torrents a page links to, each once, in the page's order */
export function torrentsOf(pages: RawPage[]): PageLink[] {
  const found = new Map<string, PageLink>();
  const add = (url: string, name: string) => {
    const { hash } = magnetInfo(url);
    const key = hash ?? /[0-9a-f]{40}/i.exec(url)?.[0].toLowerCase() ?? url;
    if (!found.has(key)) found.set(key, { url, name });
  };
  for (const page of pages) {
    for (const { href, text, about, torrentType } of page.links) {
      const label = saysNothing(text) ? about || text : text;
      const magnet = magnetFromUrl(href);
      if (magnet) {
        add(magnet, magnetInfo(magnet).name || label || magnet);
      } else if (torrentType || isTorrentAddress(href) || isDownloadAddress(href, page.url)) {
        add(href, label || fileName(href));
      }
    }
    // Written in the text, or kept in a script for a button
    for (const magnet of findMagnets(page.source)) {
      add(magnet, magnetInfo(magnet).name || magnet);
    }
  }
  return [...found.values()];
}

const activeTab = (): Promise<number> =>
  new Promise((resolve, reject) => {
    chrome.tabs.query({ active: true, currentWindow: true }, ([tab]) => {
      const err = chrome.runtime.lastError;
      if (err || tab?.id === undefined) reject(new Error(err?.message ?? 'No tab'));
      else resolve(tab.id);
    });
  });

/** Reads the torrents of a tab, or of the one on screen */
export async function readPageLinks(tabId?: number): Promise<PageLinks> {
  const id = tabId ?? (await activeTab());
  const pages = await new Promise<RawPage[]>((resolve, reject) => {
    chrome.scripting.executeScript(
      { target: { tabId: id, allFrames: true }, func: readPage },
      (results) => {
        const err = chrome.runtime.lastError;
        if (err) reject(new Error(err.message));
        else resolve((results ?? []).map(({ result }) => result as RawPage).filter(Boolean));
      }
    );
  });
  return {
    pageUrl: pages[0]?.url ?? '',
    title: pages[0]?.title ?? '',
    links: torrentsOf(pages),
  };
}
