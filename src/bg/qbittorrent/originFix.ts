/**
 * qBittorrent refuses a request whose Origin is not its own address, as a
 * guard against cross-site request forgery: it answers 401 "Unauthorized".
 * Every request an add-on makes carries its own moz-extension:// origin, so a
 * server with that guard on (the default) turns the add-on away.
 *
 * Firefox lets an add-on rewrite the headers of its own requests. This removes
 * the add-on's Origin and states the server's address as the Referer, only on
 * requests this add-on sends to the server's API — never on a page's.
 */

type HeaderListener = (details: {
  originUrl?: string;
  documentUrl?: string;
  requestHeaders?: { name: string; value?: string }[];
}) => { requestHeaders?: { name: string; value?: string }[] } | void;

interface FirefoxWebRequest {
  onBeforeSendHeaders: {
    addListener(listener: HeaderListener, filter: { urls: string[] }, extra: string[]): void;
    removeListener(listener: HeaderListener): void;
  };
}

function webRequestApi(): FirefoxWebRequest | null {
  const api = (globalThis as { browser?: { webRequest?: FirefoxWebRequest } }).browser?.webRequest;
  return api?.onBeforeSendHeaders ? api : null;
}

/** One listener per use: the client's server, and each address a probe tries */
const listeners = new Map<string, HeaderListener>();

/** The match pattern of the API under a base URL, port left out as patterns require */
export function apiPattern(baseUrl: string): string | null {
  try {
    const url = new URL(baseUrl);
    const path = url.pathname.replace(/\/+$/, '');
    return `${url.protocol}//${url.hostname}${path}/api/v2/*`;
  } catch {
    return null;
  }
}

export function installOriginFix(baseUrl: string, slot = 'client'): void {
  removeOriginFix(slot);
  const api = webRequestApi();
  const pattern = apiPattern(baseUrl);
  if (!api || !pattern) return;

  let serverOrigin: string;
  try {
    serverOrigin = new URL(baseUrl).origin;
  } catch {
    return;
  }
  const ownOrigin = chrome.runtime.getURL('');

  const listener: HeaderListener = (details) => {
    const from = details.originUrl ?? details.documentUrl ?? '';
    if (!from.startsWith(ownOrigin) || !details.requestHeaders) return;
    const headers = details.requestHeaders.filter((header) => {
      const name = header.name.toLowerCase();
      return name !== 'origin' && name !== 'referer';
    });
    headers.push({ name: 'Referer', value: `${serverOrigin}/` });
    return { requestHeaders: headers };
  };

  try {
    api.onBeforeSendHeaders.addListener(listener, { urls: [pattern] }, [
      'blocking',
      'requestHeaders',
    ]);
    listeners.set(slot, listener);
  } catch {
    // Without blocking webRequest the API key still works: it is not checked
    // against the origin
  }
}

export function removeOriginFix(slot = 'client'): void {
  const api = webRequestApi();
  const listener = listeners.get(slot);
  if (api && listener) api.onBeforeSendHeaders.removeListener(listener);
  listeners.delete(slot);
}
