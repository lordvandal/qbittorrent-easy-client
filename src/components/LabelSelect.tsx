import React, { useCallback, useState } from 'react';
import { observer } from 'mobx-react';
import Select, { Option, OptGroup } from 'rc-select';
import useRootStore from '../hooks/useRootStore';
import { getMessage, isRtl } from '../tools/i18n';
import {
  activeFilters,
  CATEGORY_PREFIX,
  filterKind,
  TRACKER_PREFIX,
  type Filter,
  type FilterKind,
} from '../stores/TorrentListStore';

const idOf = ({ label, custom }: Filter): string => JSON.stringify({ label, custom });

const isCategory = ({ label, custom }: Filter): boolean =>
  custom && label.startsWith(CATEGORY_PREFIX);

const isTracker = ({ label, custom }: Filter): boolean =>
  custom && label.startsWith(TRACKER_PREFIX);

function textOf(filter: Filter): string {
  const { label, custom } = filter;
  // A category by its own name; the bare prefix is "no category"
  if (isCategory(filter)) return label.slice(CATEGORY_PREFIX.length) || getMessage('noCategory');
  if (isTracker(filter)) return label.slice(TRACKER_PREFIX.length) || getMessage('noTracker');
  if (!custom) return label;
  // Falling back to the raw label matters for a filter another build saved: it
  // has no translation here, and an empty entry says nothing
  return getMessage(label === 'SEEDING' ? `OV_FL_${label}` : `OV_CAT_${label}`) || label;
}

const imageOf = (filter: Filter) =>
  filter.custom ? (
    <span
      className="image"
      data-image={isCategory(filter) ? 'CATEGORY' : isTracker(filter) ? 'HOST' : filter.label}
    />
  ) : null;

const ALL: Filter = { label: 'ALL', custom: true };

const KINDS: [FilterKind, string][] = [
  ['state', 'OV_COL_STATUS'],
  ['category', 'category'],
  ['tag', 'OV_COL_LABEL'],
  ['tracker', 'DT_TAB_TRACKERS'],
];

/**
 * The filters: one state, category, tag and tracker at a time, together. The
 * list stays open while they are chosen, each with the number of torrents it
 * would leave; a second click takes a filter off, and "All" takes off all.
 */
const LabelSelect = observer(() => {
  const rootStore = useRootStore();
  const config = rootStore?.config;
  const [open, setOpen] = useState(false);

  const handleSelect = useCallback(
    (id: string) => {
      if (!config) return;
      const filter = JSON.parse(id) as Filter;
      if (id === idOf(ALL)) {
        void config.setFilters([]);
        return;
      }
      const kind = filterKind(filter);
      const others = activeFilters(config).filter((other) => filterKind(other) !== kind);
      void config.setFilters([...others, filter]);
    },
    [config]
  );

  const handleDeselect = useCallback(
    (id: string) => {
      if (!config) return;
      void config.setFilters(activeFilters(config).filter((other) => idOf(other) !== id));
    },
    [config]
  );

  if (!config) return null;

  const active = activeFilters(config);

  // The list is rebuilt from the tags and categories there are NOW, while the
  // choice is kept: when its last torrent goes, a filter would be at work that
  // nobody could see or take off. It stays in the list until it is left
  const filters = rootStore.torrentList.filters.slice();
  for (const filter of active) {
    if (!filters.some((other) => idOf(other) === idOf(filter))) filters.push(filter);
  }

  const option = (filter: Filter) => {
    const text = textOf(filter);
    return (
      <Option key={idOf(filter)} value={idOf(filter)}>
        {imageOf(filter)}
        <span title={text || undefined}>{text}</span>
        {/* Counted only when it can be seen */}
        {open && <span className="count">{rootStore.torrentList.filterCount(filter)}</span>}
      </Option>
    );
  };

  const groups = KINDS.map(([kind, title]) => ({
    title,
    items: filters.filter((filter) => filterKind(filter) === kind),
  })).filter(({ items }) => items.length > 0);

  const shown = active.length ? active : [ALL];

  return (
    <li className="select">
      <Select
        // Several at once: this mode keeps the list open and marks each choice
        mode="multiple"
        // Controlled: an external change (the switch to "Downloading" after an
        // add, another window) must show here as well
        value={shown.map(idOf)}
        onSelect={handleSelect}
        onDeselect={handleDeselect}
        onDropdownVisibleChange={setOpen}
        showSearch={false}
        virtual={false}
        listHeight={500}
        // Wider than the box, so that names and counts fit; its outer edge stays put
        dropdownMatchSelectWidth={250}
        placement={isRtl() ? 'bottomLeft' : 'bottomRight'}
        suffixIcon={<span className="rc-select-arrow-icon" />}
        aria-label={getMessage('OV_CAT_ALL')}
        // One text for all the choices, instead of a tag for each
        maxTagCount={0}
        maxTagPlaceholder={
          <>
            {imageOf(shown[0])}
            <span title={shown.map(textOf).join(' + ')}>{shown.map(textOf).join(' + ')}</span>
          </>
        }
      >
        {groups.length > 1
          ? groups.map(({ title, items }) => (
              <OptGroup key={title} label={getMessage(title)}>
                {items.map(option)}
              </OptGroup>
            ))
          : filters.map(option)}
      </Select>
    </li>
  );
});

export default LabelSelect;
