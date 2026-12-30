/**
 * The magnet link the page was opened with: Firefox opens
 * index.html?magnet=<link> when one is clicked and this add-on handles them
 * (protocol_handlers in builder/transformManifest.js). Anything else is
 * ignored, since the address can be written by hand.
 */
export default function clickedMagnet(search: string): string | null {
  const link = new URLSearchParams(search).get('magnet')?.trim();
  return link && /^magnet:\?/i.test(link) ? link : null;
}
