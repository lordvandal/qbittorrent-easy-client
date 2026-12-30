import { getRoot, types } from 'mobx-state-tree';
import ListSelectStore from './ListSelectStore';
import {
  createColumnSorter,
  torrentColumnMap,
  torrentSpecialHandlers,
} from '../tools/sortByColumn';
import type { ITorrentStore } from './TorrentStore';
import searchNormalize from '../tools/searchNormalize';

// qBittorrent's own status filters, in its order
const customLabels = [
  'ALL',
  'DL',
  'SEEDING',
  'COMPL',
  'PAUSED',
  'ACTIVE',
  'INACTIVE',
  'STALLED',
  'CHECKING',
  'MOVING',
  'ERRORED',
  'TRACKER',
  'UNREGISTERED',
] as const;

const NO_LABEL = 'NO_LABEL';

/**
 * A category filter is a built-in entry whose label starts with this, the
 * category's name after it; the bare prefix is "no category". Categories and
 * tags can share a name, and they are not the same filter.
 */
export const CATEGORY_PREFIX = 'CATEGORY:';

/** The same for a tracker, by its host; the bare prefix is "no tracker" */
export const TRACKER_PREFIX = 'TRACKER:';

const STALLED_STATES = ['stalledDL', 'stalledUP'];
const CHECKING_STATES = ['checkingDL', 'checkingUP', 'checkingResumeData'];

function matchesBuiltIn(torrent: ITorrentStore, label: string): boolean {
  switch (label) {
    case 'ALL':
      return true;
    case 'DL':
      return torrent.isDownloading;
    case 'SEEDING':
      return torrent.isSeeding;
    case 'COMPL':
      return torrent.isCompleted;
    case 'ACTIVE':
      return torrent.isActive;
    case 'INACTIVE':
      return !torrent.isActive;
    case 'PAUSED':
      // Stopped by the user or by a seed limit; INACTIVE also holds
      // running torrents that merely transfer nothing right now
      return torrent.isStopped;
    case 'STALLED':
      return torrent.qbState ? STALLED_STATES.includes(torrent.qbState) : torrent.isStalled;
    case 'CHECKING':
      return torrent.qbState
        ? CHECKING_STATES.includes(torrent.qbState)
        : torrent.isChecking || torrent.isQueuedToCheckFiles;
    case 'MOVING':
      return torrent.qbState === 'moving';
    case 'ERRORED':
      return torrent.hasError;
    case 'TRACKER':
      return Boolean(torrent.trackerIssueStr);
    case 'UNREGISTERED':
      return torrent.trackerIssue === 'unregistered';
    case NO_LABEL:
      return !torrent.labels || torrent.labels.length === 0;
    default:
      if (label.startsWith(CATEGORY_PREFIX)) {
        return (torrent.category ?? '') === label.slice(CATEGORY_PREFIX.length);
      }
      if (label.startsWith(TRACKER_PREFIX)) {
        const host = label.slice(TRACKER_PREFIX.length);
        return host ? torrent.trackerHosts.includes(host) : torrent.trackerHosts.length === 0;
      }
      return false;
  }
}

export type FilterKind = 'state' | 'category' | 'tag' | 'tracker';

/** Filters of different kinds narrow the list together, one of each kind */
export function filterKind({ label, custom }: Filter): FilterKind {
  if (!custom || label === NO_LABEL) return 'tag';
  if (label.startsWith(TRACKER_PREFIX)) return 'tracker';
  return label.startsWith(CATEGORY_PREFIX) ? 'category' : 'state';
}

const isAll = ({ label, custom }: Filter): boolean => custom && label === 'ALL';

const matches = (torrent: ITorrentStore, filter: Filter): boolean =>
  filter.custom
    ? matchesBuiltIn(torrent, filter.label)
    : Boolean(torrent.labels?.includes(filter.label));

/** The filters at work: the main one and the ones added to it, without "All" */
export function activeFilters(config: {
  selectedLabel: Filter;
  extraFilters?: readonly Filter[];
}): Filter[] {
  return [config.selectedLabel, ...(config.extraFilters ?? [])]
    .filter((filter) => !isAll(filter))
    .map(({ label, custom }) => ({ label, custom }));
}

const sortTorrents = createColumnSorter(torrentColumnMap, torrentSpecialHandlers);

export interface Filter {
  label: string;
  custom: boolean;
}

const TorrentListStore = types
  .compose('TorrentListStore', ListSelectStore, types.model({}))
  .views((self) => {
    let lastIds: number[] = [];

    return {
      get filters(): Filter[] {
        // client is types.maybe on RootStore: state can be 'done' with client
        // still undefined when the initial bg sync failed — render must not crash
        const rootStore = getRoot<{
          client?: { torrents: Map<number, ITorrentStore> };
        }>(self);

        const result: Filter[] = [];
        customLabels.forEach((label) => result.push({ label, custom: true }));

        if (!rootStore.client) return result;

        // Collect unique labels from all torrents
        const labelSet = new Set<string>();
        for (const torrent of rootStore.client.torrents.values()) {
          const labels = torrent.labels;
          if (labels) {
            for (const label of labels) {
              if (label) labelSet.add(label);
            }
          }
        }

        // qBittorrent's categories: every one the server has, and the ones
        // torrents still carry; then "no category"
        const categories = new Set<string>();
        const client = rootStore.client as {
          settings?: { categories?: { name: string }[] };
        };
        for (const category of client.settings?.categories ?? []) categories.add(category.name);
        for (const torrent of rootStore.client.torrents.values()) {
          if (torrent.category) categories.add(torrent.category);
        }
        if (categories.size > 0) {
          for (const name of Array.from(categories).sort((a, b) => a.localeCompare(b))) {
            result.push({ label: CATEGORY_PREFIX + name, custom: true });
          }
          result.push({ label: CATEGORY_PREFIX, custom: true });
        }

        if (labelSet.size > 0) {
          // Add "No Label" filter
          result.push({ label: NO_LABEL, custom: true });
          // Add each unique label as a non-custom filter
          const sorted = Array.from(labelSet).sort((a, b) => a.localeCompare(b));
          for (const label of sorted) {
            result.push({ label, custom: false });
          }
        }

        const hosts = new Set<string>();
        for (const torrent of rootStore.client.torrents.values()) {
          for (const host of torrent.trackerHosts) hosts.add(host);
        }
        if (hosts.size > 0) {
          for (const host of Array.from(hosts).sort((a, b) => a.localeCompare(b))) {
            result.push({ label: TRACKER_PREFIX + host, custom: true });
          }
          result.push({ label: TRACKER_PREFIX, custom: true });
        }

        return result;
      },
      get filteredTorrents(): ITorrentStore[] {
        // Same maybe-guard as filters: config and client may not be attached yet
        const rootStore = getRoot<{
          config?: {
            selectedLabel: Filter;
            extraFilters?: Filter[];
            hideSeedingTorrents: boolean;
            hideFinishedTorrents: boolean;
            searchQuery: string;
          };
          client?: {
            torrents: Map<number, ITorrentStore>;
          };
        }>(self);
        if (!rootStore.config || !rootStore.client) return [];
        const active = activeFilters(rootStore.config);
        const result: ITorrentStore[] = [];
        for (const torrent of rootStore.client.torrents.values()) {
          if (active.every((filter) => matches(torrent, filter))) result.push(torrent);
        }

        const { hideSeedingTorrents, hideFinishedTorrents, searchQuery } = rootStore.config;
        let filtered = result;

        if (hideSeedingTorrents || hideFinishedTorrents) {
          filtered = filtered.filter((torrent) => {
            if (hideSeedingTorrents && torrent.isSeeding) {
              return false;
            }
            // What the list calls finished: stopped with nothing left to get,
            // or stopped by the daemon at its seeding limit. Transmission's
            // own flag is only the second, so torrents shown as finished stayed
            if (
              hideFinishedTorrents &&
              (torrent.isFinished || (torrent.isStopped && torrent.percentDone === 1))
            ) {
              return false;
            }
            return true;
          });
        }

        if (searchQuery) {
          // Diacritic-insensitive, like the name sort: a plain toLowerCase
          // match meant 'amelie' could not find 'Amélie'
          const query = searchNormalize(searchQuery);
          filtered = filtered.filter((torrent) => searchNormalize(torrent.name).includes(query));
        }

        return filtered;
      },
      get sortedTorrents(): ITorrentStore[] {
        const rootStore = getRoot<{
          config?: {
            torrentsSort: { by: string; direction: 1 | -1 };
          };
        }>(self);
        if (!rootStore.config) return [];
        const { by, direction } = rootStore.config.torrentsSort;
        return sortTorrents(
          this.filteredTorrents as unknown as { [key: string]: unknown }[],
          by,
          direction
        ) as unknown as ITorrentStore[];
      },
      /** The same array while the order is the same: most news of a torrent does not move it */
      get sortedTorrentIds(): number[] {
        const ids = this.sortedTorrents.map((torrent) => torrent.id);
        if (ids.length !== lastIds.length || ids.some((id, i) => id !== lastIds[i])) lastIds = ids;
        return lastIds;
      },
      get visibleCount(): number {
        return this.filteredTorrents.length;
      },
      /** Whether a category or a search, both in sight, leaves torrents out */
      get isNarrowed(): boolean {
        const { config } = getRoot<{
          config?: { selectedLabel: Filter; extraFilters?: Filter[]; searchQuery: string };
        }>(self);
        if (!config) return false;
        return !!config.searchQuery || activeFilters(config).length > 0;
      },
      /**
       * How many torrents a filter would show beside the ones of other kinds
       * already at work: what choosing it leads to
       */
      filterCount(filter: Filter): number {
        const rootStore = getRoot<{
          config?: { selectedLabel: Filter; extraFilters?: Filter[] };
          client?: { torrents: Map<number, ITorrentStore> };
        }>(self);
        if (!rootStore.config || !rootStore.client) return 0;
        const others = activeFilters(rootStore.config).filter(
          (other) => filterKind(other) !== filterKind(filter)
        );
        let count = 0;
        for (const torrent of rootStore.client.torrents.values()) {
          if (matches(torrent, filter) && others.every((other) => matches(torrent, other))) count++;
        }
        return count;
      },
      get _sortedIds(): number[] {
        return this.sortedTorrentIds;
      },
    };
  })
  .actions((self) => {
    return {
      afterCreate() {
        self.startSortedIdsWatcher();
      },
      beforeDestroy() {
        self.stopSortedIdsWatcher();
      },
    };
  });

export default TorrentListStore;
