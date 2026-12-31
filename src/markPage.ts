/**
 * Put into the pages of the sites the user listed, and no others: marks the
 * links to torrents the server already has. The page is read here, compared in
 * the background, and shown nothing but which of its own links to mark.
 */
import type { OwnedLink } from './tools/ownedTorrents';

declare global {
  interface Window {
    __qbtMarks?: boolean;
  }
}

const MAX_LINKS = 5000;
/** A page that adds rows as it is scrolled: once it has settled */
const SETTLE_DELAY = 700;

const clean = (text: string | null) => (text ?? '').replace(/\s+/g, ' ').trim().slice(0, 300);

function markOf({ progress }: OwnedLink): HTMLElement {
  const mark = document.createElement('span');
  const whole = progress >= 1;
  const percent = `${Math.floor(progress * 100)}%`;
  mark.dataset.qbtMark = '';
  mark.textContent = whole ? '✓' : percent;
  mark.title = `qBittorrent: ${percent}`;
  // Its own style, whatever the site's is
  mark.style.cssText = `all: initial; display: inline-block; margin: 0 4px; padding: 0 5px; border-radius: 3px; font: bold 11px/16px sans-serif; color: #fff; background: ${whole ? '#1a7f37' : '#0969da'}; cursor: default;`;
  return mark;
}

let running = false;
let again = false;

async function scan(): Promise<void> {
  if (running) {
    again = true;
    return;
  }
  running = true;
  try {
    const anchors = Array.from(document.links).slice(0, MAX_LINKS);
    const links = anchors.map((anchor) => ({
      href: String(anchor.href),
      text: clean(anchor.textContent) || clean(anchor.getAttribute('title')),
    }));
    const owned = await new Promise<OwnedLink[] | undefined>((resolve) => {
      chrome.runtime.sendMessage(
        { action: 'markPage', links },
        (answer?: { result?: OwnedLink[] }) => {
          // The add-on was updated or removed: this copy has no one to ask
          void chrome.runtime.lastError;
          resolve(answer?.result);
        }
      );
    });
    if (!owned) return;
    document.querySelectorAll('[data-qbt-mark]').forEach((mark) => mark.remove());
    // Once in a row, at the first of its links: the name, on most sites
    const rows = new Map<Element, Set<string>>();
    for (const link of owned) {
      const anchor = anchors[link.index];
      const row = anchor.closest('tr, li, article') ?? anchor;
      const known = rows.get(row) ?? new Set<string>();
      if (known.has(link.hash)) continue;
      rows.set(row, known.add(link.hash));
      anchor.after(markOf(link));
    }
  } finally {
    running = false;
    if (again) {
      again = false;
      later();
    }
  }
}

let timer: ReturnType<typeof setTimeout> | undefined;
function later(): void {
  clearTimeout(timer);
  timer = setTimeout(() => void scan(), SETTLE_DELAY);
}

const isMark = (node: Node) => node instanceof HTMLElement && node.dataset.qbtMark !== undefined;

if (!window.__qbtMarks) {
  window.__qbtMarks = true;
  void scan();
  new MutationObserver((changes) => {
    const theirs = changes.some(({ addedNodes }) =>
      Array.from(addedNodes).some((node) => node.nodeType === Node.ELEMENT_NODE && !isMark(node))
    );
    if (theirs) later();
  }).observe(document.documentElement, { childList: true, subtree: true });
  // Added from this page, or finished meanwhile
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) later();
  });
}
