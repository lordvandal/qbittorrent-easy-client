import type { AddRule } from '../types/addRule';
import { listTrackers } from './infoHash';
import parseLabels from './parseLabels';
import { announceHost, hostMatches, parseTrackerHost } from './seedTimeRules';

export function isAddRule(value: unknown): value is AddRule {
  if (typeof value !== 'object' || value === null) return false;
  const rule = value as Record<string, unknown>;
  return (
    typeof rule.site === 'string' &&
    parseTrackerHost(rule.site) === rule.site &&
    typeof rule.category === 'string' &&
    typeof rule.labels === 'string' &&
    typeof rule.folder === 'string' &&
    (rule.start === '' || rule.start === 'start' || rule.start === 'paused')
  );
}

/** The trackers a magnet names */
export function magnetTrackers(magnet: string): string[] {
  const query = magnet.slice(magnet.indexOf('?') + 1);
  return [...new URLSearchParams(query)]
    .filter(([key]) => /^tr(?:\.\d+)?$/i.test(key))
    .map(([, value]) => value);
}

export interface TorrentOrigin {
  /** The page it was found on */
  pageUrl?: string;
  /** Its link: a magnet, or the address of a .torrent */
  url?: string;
  /** The bytes of the .torrent */
  file?: Uint8Array;
}

/** The hosts a torrent has to do with: its page, its link and its trackers */
export function originHosts({ pageUrl, url, file }: TorrentOrigin): string[] {
  const addresses = [
    pageUrl,
    ...(url && /^magnet:/i.test(url) ? magnetTrackers(url) : [url]),
    ...(file ? listTrackers(file) : []),
  ];
  const hosts = addresses.map((address) => (address ? announceHost(address) : null));
  return [...new Set(hosts.filter((host): host is string => host !== null))];
}

/** The rule for these hosts: of several, the one that says most about where */
export function findAddRule(rules: readonly AddRule[], hosts: string[]): AddRule | undefined {
  let found: AddRule | undefined;
  for (const rule of rules) {
    if (!hosts.some((host) => hostMatches(host, rule.site))) continue;
    if (!found || rule.site.length > found.site.length) found = rule;
  }
  return found;
}

interface AddChoice {
  directory?: string;
  options?: { category?: string; labels?: string[]; paused?: boolean };
}

/** A rule as the choices of an add; what was chosen already wins over it */
export function applyAddRule<T extends AddChoice['options']>(
  rule: AddRule,
  directory: string | undefined,
  options: T
): { directory: string | undefined; options: T } {
  const labels = parseLabels(rule.labels);
  const own = {
    ...(rule.category && { category: rule.category }),
    ...(labels.length > 0 && { labels }),
    ...(rule.start && { paused: rule.start === 'paused' }),
  };
  return {
    // An empty one was chosen: the default folder
    directory: directory ?? (rule.folder || undefined),
    options: { ...own, ...options } as T,
  };
}
