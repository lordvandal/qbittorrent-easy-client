/**
 * The window the page was opened to show: the context menu and the keyboard
 * shortcuts open index.html?page=…, ?search=… or ?paste.
 */
export default function askedDialog(
  search: string
): { type: string; [key: string]: unknown } | null {
  const params = new URLSearchParams(search);
  const tabId = Number(params.get('page') ?? NaN);
  if (Number.isInteger(tabId)) return { type: 'pageLinks', tabId };
  const query = params.get('search')?.trim();
  if (query) return { type: 'search', query };
  if (params.has('paste')) return { type: 'putUrl', paste: true };
  return null;
}
