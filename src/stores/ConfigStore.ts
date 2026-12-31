import type { Instance } from 'mobx-state-tree';
import {
  addDisposer,
  getPropertyMembers,
  getSnapshot,
  resolveIdentifier,
  types,
  cast,
} from 'mobx-state-tree';
import { autorun } from 'mobx';
import { setBinaryUnits } from '../tools/format';
import { storageSet } from '../tools/chromeStorage';
import getLogger from '../tools/getLogger';
import { buildServerUrl } from '../tools/serverUrl';
import type { AddRuleStart } from '../types/addRule';
import type { SavedView, ServerProfile } from '../types/servers';
import { BG_UPDATE_INTERVAL, UI_UPDATE_INTERVAL } from '../constants';

const logger = getLogger('ConfigStore');

interface ColumnDef {
  column: string;
  display: number;
  order: number;
  width: number;
  lang: string;
}

const defaultTorrentListColumnList: ColumnDef[] = [
  { column: 'checkbox', display: 1, order: 0, width: 28, lang: 'selectAll' },
  { column: 'name', display: 1, order: 1, width: 519, lang: 'OV_COL_NAME' },
  { column: 'order', display: 0, order: 1, width: 30, lang: 'OV_COL_ORDER' },
  { column: 'remaining', display: 0, order: 1, width: 80, lang: 'OV_COL_REMAINING' },
  { column: 'done', display: 1, order: 1, width: 103, lang: 'OV_COL_DONE' },
  { column: 'status', display: 1, order: 1, width: 94, lang: 'OV_COL_STATUS' },
  { column: 'downspd', display: 1, order: 1, width: 54, lang: 'OV_COL_DOWNSPD' },
  { column: 'upspd', display: 1, order: 1, width: 49, lang: 'OV_COL_UPSPD' },
  { column: 'size', display: 1, order: 1, width: 52, lang: 'OV_COL_SIZE' },
  { column: 'seeds', display: 0, order: 1, width: 40, lang: 'OV_COL_SEEDS' },
  { column: 'peers', display: 0, order: 1, width: 40, lang: 'OV_COL_PEERS' },
  { column: 'seeds_peers', display: 1, order: 1, width: 51, lang: 'OV_COL_SEEDS_PEERS' },
  { column: 'eta', display: 1, order: 1, width: 26, lang: 'OV_COL_ETA' },
  { column: 'upped', display: 1, order: 1, width: 80, lang: 'OV_COL_UPPED' },
  { column: 'downloaded', display: 0, order: 1, width: 80, lang: 'OV_COL_DOWNLOADED' },
  { column: 'shared', display: 1, order: 1, width: 91, lang: 'OV_COL_SHARED' },
  { column: 'added', display: 1, order: 1, width: 94, lang: 'OV_COL_DATE_ADDED' },
  { column: 'completed', display: 1, order: 1, width: 110, lang: 'OV_COL_DATE_COMPLETED' },
  { column: 'category', display: 0, order: 1, width: 100, lang: 'category' },
  { column: 'label', display: 0, order: 1, width: 100, lang: 'OV_COL_LABEL' },
  { column: 'availability', display: 0, order: 1, width: 70, lang: 'availability' },
  { column: 'timeActive', display: 0, order: 1, width: 90, lang: 'timeActive' },
  { column: 'activity', display: 0, order: 1, width: 110, lang: 'OV_COL_ACTIVITY' },
  { column: 'started', display: 0, order: 1, width: 110, lang: 'OV_COL_STARTED' },
  { column: 'edited', display: 0, order: 1, width: 110, lang: 'OV_COL_EDITED' },
  { column: 'sizeWhenDone', display: 0, order: 1, width: 70, lang: 'OV_COL_SIZE_WHEN_DONE' },
  { column: 'actions', display: 1, order: 0, width: 52, lang: 'Actions' },
];

const defaultTorrentListColumnListPopup: ColumnDef[] = [
  { column: 'checkbox', display: 1, order: 0, width: 28, lang: 'selectAll' },
  { column: 'name', display: 1, order: 1, width: 423, lang: 'OV_COL_NAME' },
  { column: 'order', display: 0, order: 1, width: 30, lang: 'OV_COL_ORDER' },
  { column: 'remaining', display: 0, order: 1, width: 80, lang: 'OV_COL_REMAINING' },
  { column: 'done', display: 1, order: 1, width: 93, lang: 'OV_COL_DONE' },
  { column: 'status', display: 1, order: 1, width: 112, lang: 'OV_COL_STATUS' },
  { column: 'size', display: 1, order: 1, width: 77, lang: 'OV_COL_SIZE' },
  { column: 'seeds', display: 0, order: 1, width: 40, lang: 'OV_COL_SEEDS' },
  { column: 'peers', display: 0, order: 1, width: 40, lang: 'OV_COL_PEERS' },
  { column: 'seeds_peers', display: 0, order: 1, width: 50, lang: 'OV_COL_SEEDS_PEERS' },
  { column: 'downspd', display: 0, order: 1, width: 80, lang: 'OV_COL_DOWNSPD' },
  { column: 'upspd', display: 0, order: 1, width: 80, lang: 'OV_COL_UPSPD' },
  { column: 'eta', display: 0, order: 1, width: 60, lang: 'OV_COL_ETA' },
  { column: 'upped', display: 0, order: 1, width: 80, lang: 'OV_COL_UPPED' },
  { column: 'downloaded', display: 0, order: 1, width: 80, lang: 'OV_COL_DOWNLOADED' },
  { column: 'shared', display: 0, order: 1, width: 70, lang: 'OV_COL_SHARED' },
  { column: 'added', display: 0, order: 1, width: 140, lang: 'OV_COL_DATE_ADDED' },
  { column: 'completed', display: 0, order: 1, width: 140, lang: 'OV_COL_DATE_COMPLETED' },
  { column: 'category', display: 0, order: 1, width: 100, lang: 'category' },
  { column: 'label', display: 0, order: 1, width: 100, lang: 'OV_COL_LABEL' },
  { column: 'availability', display: 0, order: 1, width: 70, lang: 'availability' },
  { column: 'timeActive', display: 0, order: 1, width: 90, lang: 'timeActive' },
  { column: 'activity', display: 0, order: 1, width: 140, lang: 'OV_COL_ACTIVITY' },
  { column: 'started', display: 0, order: 1, width: 140, lang: 'OV_COL_STARTED' },
  { column: 'edited', display: 0, order: 1, width: 140, lang: 'OV_COL_EDITED' },
  { column: 'sizeWhenDone', display: 0, order: 1, width: 80, lang: 'OV_COL_SIZE_WHEN_DONE' },
  { column: 'actions', display: 1, order: 0, width: 52, lang: 'Actions' },
];

const defaultFileListColumnList: ColumnDef[] = [
  { column: 'checkbox', display: 1, order: 0, width: 34, lang: 'selectAll' },
  // The least it is given: it takes all the room the others leave
  { column: 'name', display: 1, order: 1, width: 260, lang: 'FI_COL_NAME' },
  { column: 'size', display: 1, order: 1, width: 82, lang: 'FI_COL_SIZE' },
  { column: 'downloaded', display: 1, order: 1, width: 98, lang: 'OV_COL_DOWNLOADED' },
  { column: 'done', display: 1, order: 1, width: 98, lang: 'OV_COL_DONE' },
  { column: 'prio', display: 1, order: 1, width: 156, lang: 'FI_COL_PRIO' },
];

const ColumnStore = types
  .model('ColumnsStore', {
    column: types.identifier,
    display: types.number,
    order: types.number,
    width: types.number,
    lang: types.string,
  })
  .actions((self) => {
    return {
      setWidth(value: number) {
        self.width = value;
      },
      toggleDisplay() {
        self.display = self.display ? 0 : 1;
      },
    };
  });

const TorrentsColumnStore = types.compose('TorrentsColumnsStore', ColumnStore, types.model({}));
const FilesColumnStore = types.compose('FilesColumnsStore', ColumnStore, types.model({}));

const FolderStore = types.model('FolderStore', {
  name: types.string,
  path: types.string,
});

/** Stop a torrent once it has seeded this long on this tracker */
const SeedTimeRuleStore = types.model('SeedTimeRuleStore', {
  tracker: types.string,
  hours: types.number,
  enabled: types.boolean,
});

/** What a torrent from a site or on a tracker is added with */
const AddRuleStore = types.model('AddRuleStore', {
  site: types.string,
  category: types.string,
  labels: types.string,
  folder: types.string,
  start: types.enumeration<AddRuleStart>('AddRuleStart', ['', 'start', 'paused']),
});

const SavedViewStore = types.model('SavedViewStore', {
  name: types.string,
  filters: types.array(types.model({ label: types.string, custom: types.boolean })),
  search: types.string,
  sort: types.model({ by: types.string, direction: types.number }),
});

const SelectedLabelStore = types
  .model('SelectedLabelStore', {
    label: types.string,
    custom: types.boolean,
  })
  .views((self) => {
    return {
      get id(): string {
        return JSON.stringify({
          label: self.label,
          custom: self.custom,
        });
      },
    };
  });

const ConfigStore = types
  .model('ConfigStore', {
    hostname: types.optional(types.string, ''),
    ssl: types.optional(types.boolean, true),
    port: types.optional(types.number, 8080),
    pathname: types.optional(types.string, ''),
    webPathname: types.optional(types.string, ''),

    authenticationRequired: types.optional(types.boolean, true),
    login: types.optional(types.string, ''),
    password: types.optional(types.string, ''),

    showActiveCountBadge: types.optional(types.boolean, true),
    /** What the number on the toolbar icon counts */
    badgeCount: types.optional(types.enumeration(['downloading', 'seeding', 'all']), 'downloading'),
    /** Sizes and speeds in KiB/MiB/GiB (1024) or in kB/MB/GB (1000) */
    sizeUnits: types.optional(types.enumeration(['binary', 'decimal']), 'binary'),
    showDownloadCompleteNotifications: types.optional(types.boolean, true),
    backgroundUpdateInterval: types.optional(types.number, BG_UPDATE_INTERVAL),
    uiUpdateInterval: types.optional(types.number, UI_UPDATE_INTERVAL),

    hideSeedingTorrents: types.optional(types.boolean, false),
    hideFinishedTorrents: types.optional(types.boolean, false),
    showSpeedGraph: types.optional(types.boolean, true),

    selectDownloadCategoryAfterPutTorrentFromContextMenu: types.optional(types.boolean, false),
    /** A magnet clicked on a page: the add window, or added at once */
    magnetClick: types.optional(types.enumeration(['dialog', 'add']), 'dialog'),
    treeViewContextMenu: types.optional(types.boolean, true),
    putDefaultPathInContextMenu: types.optional(types.boolean, true),

    // Solid: the grey at 40% the original used was barely readable on a
    // toolbar icon
    badgeColor: types.optional(types.string, '217,48,37,1'),

    showFreeSpace: types.optional(types.boolean, true),
    /** In GiB: qBittorrent tells what is free, not the size of the disk. 0 turns a level off */
    diskLowGib: types.optional(types.number, 10),
    diskCriticalGib: types.optional(types.number, 2),
    diskSpaceNotification: types.optional(types.boolean, false),

    searchQuery: types.optional(types.string, ''),
    /** A folder of _locales, or '' to follow the browser */
    language: types.optional(types.string, ''),
    theme: types.optional(types.enumeration(['light', 'dark', 'system']), 'system'),
    /** How the torrent list is drawn: the table, or two lines per torrent */
    layout: types.optional(types.enumeration(['classic', 'modern']), 'classic'),

    folders: types.array(FolderStore),

    seedTimeLimits: types.array(SeedTimeRuleStore),

    addRules: types.array(AddRuleStore),

    views: types.array(SavedViewStore),

    /** Hosts of the sites whose pages show which torrents are here already */
    markSites: types.array(types.string),

    /**
     * Every server, once there are several; empty with a single one. The one
     * at work has its settings in the fields above (see tools/servers.ts).
     */
    servers: types.array(
      types.model('SavedServer', {
        id: types.string,
        name: types.string,
        profile: types.frozen<ServerProfile>(),
      })
    ),
    serverId: types.optional(types.string, ''),

    isPopupMode: types.optional(types.boolean, false),

    torrentColumns: types.optional(types.array(TorrentsColumnStore), defaultTorrentListColumnList),
    torrentColumnsPopup: types.optional(
      types.array(TorrentsColumnStore),
      defaultTorrentListColumnListPopup
    ),
    filesColumns: types.optional(types.array(FilesColumnStore), defaultFileListColumnList),

    torrentsSort: types.optional(
      types.model({
        by: types.string,
        direction: types.optional(types.number, 1),
      }),
      { by: 'added', direction: -1 }
    ),

    filesSort: types.optional(
      types.model({
        by: types.string,
        direction: types.optional(types.number, 1),
      }),
      { by: 'name' }
    ),

    selectedLabel: types.optional(SelectedLabelStore, { label: 'ALL', custom: true }),
    /** Filters beside the main one: at most one per kind (state, category, tag) */
    extraFilters: types.optional(
      types.array(types.model({ label: types.string, custom: types.boolean })),
      []
    ),

    detailPeerWidths: types.optional(types.frozen<Record<string, number>>(), {}),

    configVersion: types.optional(types.number, 2),
  })
  .actions((self) => {
    return {
      setKeyValue(keyValue: Record<string, unknown>) {
        // Per key, not one Object.assign: a single wrongly-typed value (a
        // hand-edited backup, a version skew) threw mid-assignment and silently
        // dropped every remaining key of the batch, in the background AND in
        // every open page
        Object.entries(keyValue).forEach(([key, value]) => {
          try {
            (self as unknown as Record<string, unknown>)[key] = value;
          } catch (err) {
            logger.error(`setKeyValue: ignoring bad value for ${key}`, err);
          }
        });
      },
      setPopupMode(isPopup: boolean) {
        self.isPopupMode = isPopup;
      },
      moveTorrentsColumn(from: string, to: string) {
        const sourceColumns = self.isPopupMode ? self.torrentColumnsPopup : self.torrentColumns;
        const column = sourceColumns.find((c) => c.column === from);
        const columnTarget = sourceColumns.find((c) => c.column === to);

        if (!column || !columnTarget) return;

        // Reorder via snapshots, not live nodes: ColumnStore.column is a
        // types.identifier, so reassigning self.torrentColumns[Popup] with an
        // array that still holds live nodes from that very array makes
        // mobx-state-tree try to tear down nodes it's simultaneously
        // reconciling back in, crashing with "no longer part of a state tree"
        // (this reordering broke silently across the mobx-state-tree 5→7
        // bump; nothing exercised it until this store had tests). Snapshots
        // are plain data, so identifier-based reconciliation just reorders
        // the existing nodes in place instead.
        const columns = moveColumn(
          sourceColumns.map((c) => getSnapshot(c)),
          getSnapshot(column),
          getSnapshot(columnTarget)
        );

        if (self.isPopupMode) {
          self.torrentColumnsPopup = cast(columns);
          return storageSet({
            torrentColumnsPopup: columns,
          });
        } else {
          self.torrentColumns = cast(columns);
          return storageSet({
            torrentColumns: columns,
          });
        }
      },
      saveTorrentsColumns() {
        if (self.isPopupMode) {
          return storageSet({
            torrentColumnsPopup: self.torrentColumnsPopup.toJSON(),
          });
        } else {
          return storageSet({
            torrentColumns: self.torrentColumns.toJSON(),
          });
        }
      },
      moveFilesColumn(from: string, to: string) {
        const column = resolveIdentifier(FilesColumnStore, self, from);
        const columnTarget = resolveIdentifier(FilesColumnStore, self, to);

        if (!column || !columnTarget) return;

        // Same live-node-vs-snapshot pitfall as moveTorrentsColumn above.
        const columns = moveColumn(
          self.filesColumns.map((c) => getSnapshot(c)),
          getSnapshot(column),
          getSnapshot(columnTarget)
        );

        self.filesColumns = cast(columns);
        return storageSet({
          filesColumns: columns,
        });
      },
      saveFilesColumns() {
        return storageSet({
          filesColumns: self.filesColumns.toJSON(),
        });
      },
      setTorrentsSort(by: string, direction: number) {
        self.torrentsSort = cast({ by, direction });
        return storageSet({
          torrentsSort: { by, direction },
        });
      },
      setFilesSort(by: string, direction: number) {
        self.filesSort = cast({ by, direction });
        return storageSet({
          filesSort: { by, direction },
        });
      },
      setSelectedLabel(label: string, isCustom: boolean) {
        self.selectedLabel = cast({ label, custom: isCustom });
        // Set from outside the menu (a torrent just added is shown under
        // "Downloading"): a category left on could hide the very torrent
        const hadExtra = self.extraFilters.length > 0;
        if (hadExtra) self.extraFilters = cast([]);
        return storageSet({
          selectedLabel: { label, custom: isCustom },
          ...(hadExtra ? { extraFilters: [] } : {}),
        });
      },
      /** The first filter is the main one; none is "All" */
      setFilters(filters: { label: string; custom: boolean }[]) {
        const [selectedLabel = { label: 'ALL', custom: true }, ...extraFilters] = filters;
        self.selectedLabel = cast({ ...selectedLabel });
        self.extraFilters = cast(extraFilters);
        return storageSet({ selectedLabel, extraFilters });
      },
      /** The list as it is now, under a name; one of that name is replaced */
      saveView(name: string) {
        const { selectedLabel, extraFilters, searchQuery, torrentsSort } = self;
        const view: SavedView = {
          name,
          filters: [selectedLabel, ...extraFilters].map(({ label, custom }) => ({ label, custom })),
          search: searchQuery,
          sort: { by: torrentsSort.by, direction: torrentsSort.direction },
        };
        const others = getSnapshot(self.views).filter((other) => other.name !== name);
        const views = [...others, view].sort((a, b) => a.name.localeCompare(b.name));
        self.views = cast(views as never);
        return storageSet({ views });
      },
      removeView(name: string) {
        const views = getSnapshot(self.views).filter((other) => other.name !== name);
        self.views = cast(views as never);
        return storageSet({ views });
      },
      applyView({ filters, search, sort }: SavedView) {
        const [selectedLabel = { label: 'ALL', custom: true }, ...extraFilters] = filters.map(
          ({ label, custom }) => ({ label, custom })
        );
        const torrentsSort = { by: sort.by, direction: sort.direction };
        self.selectedLabel = cast({ ...selectedLabel });
        self.extraFilters = cast(extraFilters);
        self.searchQuery = search;
        self.torrentsSort = cast(torrentsSort);
        return storageSet({ selectedLabel, extraFilters, torrentsSort });
      },
      setOptions(obj: Record<string, unknown>) {
        Object.assign(self, obj);
        return storageSet(obj);
      },
      setSearchQuery(query: string) {
        self.searchQuery = query;
      },
      setDetailPeerWidths(widths: Record<string, number>) {
        self.detailPeerWidths = widths;
        return storageSet({ detailPeerWidths: widths });
      },
    };
  })
  .views((self) => {
    return {
      get url(): string {
        return buildServerUrl(self);
      },
      get webUiUrl(): string {
        // Credentials are deliberately NOT embedded in the URL: browsers leak
        // them into DOM/history and don't apply them to the page's background
        // RPC requests. Authentication is injected as an Authorization header
        // by the background declarativeNetRequest rule (src/bg/webUiAuthRule.ts).
        return buildServerUrl({
          ssl: self.ssl,
          hostname: self.hostname,
          port: self.port,
          // Empty: the Web UI is at the base path, where the API is
          pathname: self.webPathname || `${self.pathname}/`,
        });
      },
      get activeTorrentColumns() {
        return self.isPopupMode ? self.torrentColumnsPopup : self.torrentColumns;
      },
      get visibleTorrentColumns() {
        return this.activeTorrentColumns.filter((column) => column.display);
      },
      get visibleFileColumns() {
        return self.filesColumns.filter((column) => column.display);
      },
      /**
       * trackerStats is the heaviest field of the poll (~25 subfields per
       * tracker, per torrent) and only feeds the swarm-wide 'seeds'/'peers'
       * columns, both hidden by default. The 'seeds_peers' column shows
       * CONNECTED peers instead, which come from cheap scalar fields, so it
       * does not count here. The details dialog fetches trackerStats on its own.
       */
      get needsTrackerStats(): boolean {
        const trackerColumns = ['seeds', 'peers'];
        return (
          self.torrentColumns.some((c) => c.display && trackerColumns.includes(c.column)) ||
          self.torrentColumnsPopup.some((c) => c.display && trackerColumns.includes(c.column))
        );
      },
    };
  })
  .actions((self) => {
    // Keeps both extension contexts (service worker and pages) in sync
    const storageChangeListener = (
      changes: Record<string, chrome.storage.StorageChange>,
      namespace: string
    ) => {
      if (namespace === 'local') {
        const keyValue: Record<string, unknown> = {};
        Object.entries(changes).forEach(([key, { newValue }]) => {
          if (configKeys.includes(key)) {
            keyValue[key] = newValue;
          }
        });
        self.setKeyValue(keyValue);
      }
    };

    return {
      afterCreate() {
        chrome.storage.onChanged.addListener(storageChangeListener);
        // Every size and speed on the page follows this one setting
        addDisposer(
          self,
          autorun(() => setBinaryUnits(self.sizeUnits !== 'decimal'))
        );
      },
      beforeDestroy() {
        chrome.storage.onChanged.removeListener(storageChangeListener);
      },
    };
  });

function moveColumn<T>(columns: T[], column: T, columnTarget: T): T[] {
  const pos = columns.indexOf(column);
  const posTarget = columns.indexOf(columnTarget);

  columns.splice(pos, 1);

  if (pos < posTarget) {
    columns.splice(columns.indexOf(columnTarget) + 1, 0, column);
  } else {
    columns.splice(columns.indexOf(columnTarget), 0, column);
  }

  return columns;
}

const configKeys = Object.keys(getPropertyMembers(ConfigStore).properties);

export type IConfigStore = Instance<typeof ConfigStore>;
export default ConfigStore;
export {
  configKeys,
  SelectedLabelStore,
  defaultTorrentListColumnList,
  defaultTorrentListColumnListPopup,
  defaultFileListColumnList,
};
