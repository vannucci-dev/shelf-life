import { useMemo, useState, type ReactNode } from 'react';
import { LOCATIONS, toLocalIsoDate, type Item, type Location } from '../domain';
import { useAddedBy } from '../household/members';
import { ItemSearchIndex } from '../search/searchIndex';
import {
  AllIcon,
  BarcodeIcon,
  Button,
  FreezerIcon,
  FridgeIcon,
  LimeLogo,
  PantryIcon,
  SearchIcon,
  SegmentedControl,
  Skeleton,
  SpicesIcon,
  type Segment,
} from '../ui';
import { ItemRow } from './ItemRow';
import { LOCATION_LABELS, LOCATION_SHORT_LABELS } from './locations';
import { useInventory } from './useInventory';
import { useItemSheets } from './useItemSheets';

/** What the location control shows: every location, or one. */
export type LocationFilter = Location | 'all';

const LOCATION_ICONS: Readonly<Record<Location, ReactNode>> = {
  fridge: <FridgeIcon />,
  freezer: <FreezerIcon />,
  pantry: <PantryIcon />,
  spice_rack: <SpicesIcon />,
};

const SEGMENTS: readonly Segment[] = [
  { id: 'all', label: 'All', icon: <AllIcon /> },
  ...LOCATIONS.map((l) => ({ id: l, label: LOCATION_SHORT_LABELS[l], icon: LOCATION_ICONS[l] })),
];

interface Props {
  selected: LocationFilter;
  onSelect: (location: LocationFilter) => void;
  /** The empty state's buttons: scan, or the item form. */
  onScan: () => void;
  onAddManually: () => void;
}

const itemCount = (n: number) => `${n} ${n === 1 ? 'item' : 'items'}`;

/**
 * Inventory (task 27; boards Inventory, InventoryEmpty). One search field and
 * the 5-cell location control over the items, always soonest expiry first with
 * undated items last (Req 6.1–6.3). "All" groups them by location with counts.
 * There is no sort or status filter (Req 6.2). Every entry of a name shows, each
 * with its own quantity and date (Req 6.3). Rows open the item detail sheet.
 */
export function InventoryScreen({ selected, onSelect, onScan, onAddManually }: Props) {
  const { items, soonDays, refresh } = useInventory();
  const { open, ui } = useItemSheets(refresh);
  const addedBy = useAddedBy();
  const [query, setQuery] = useState('');
  const [index] = useState(() => new ItemSearchIndex());
  const today = toLocalIsoDate();

  const groups = useMemo(() => {
    if (!items) return [];
    index.sync(items);
    const matches = index.search(query);
    const shown = items.filter(
      (i) => (selected === 'all' || i.location === selected) && (!matches || matches.has(i.id)),
    );
    const locations = selected === 'all' ? LOCATIONS : [selected];
    return locations
      .map((location) => ({ location, items: shown.filter((i) => i.location === location) }))
      .filter((g) => g.items.length > 0);
  }, [items, index, query, selected]);

  if (items === null) return <Skeleton rows={5} label="Loading your food" />;

  if (items.length === 0) {
    return (
      <>
        <section className="home-welcome" aria-labelledby="inventory-empty-title">
          <LimeLogo size={96} />
          <div className="home-welcome-text">
            <h2 id="inventory-empty-title">Nothing here yet</h2>
            <p>Everything you add shows up here, sorted into Fridge, Freezer, Pantry and Spices.</p>
          </div>
          <button type="button" className="home-primary large" onClick={onScan}>
            <BarcodeIcon size={22} />
            Scan your first item
          </button>
          <button type="button" className="home-secondary" onClick={onAddManually}>
            Add it yourself
          </button>
        </section>
        {ui}
      </>
    );
  }

  const trimmed = query.trim();
  const renderRow = (item: Item) => {
    // Rows name other people only; your own items stay uncluttered.
    const by = addedBy(item);
    return (
      <ItemRow
        key={item.id}
        item={item}
        today={today}
        soonDays={soonDays}
        addedBy={by && !by.mine ? by.text : null}
        onOpen={open}
      />
    );
  };

  return (
    <>
      <form className="inventory-search" role="search" onSubmit={(e) => e.preventDefault()}>
        <label className="search-field">
          <SearchIcon size={20} />
          <span className="visually-hidden">Search items</span>
          <input
            type="search"
            value={query}
            placeholder={`Search ${itemCount(items.length)}`}
            autoComplete="off"
            enterKeyHint="search"
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
      </form>

      <SegmentedControl
        label="Locations"
        idPrefix="inventory-"
        segments={SEGMENTS}
        selected={selected}
        onSelect={(id) => onSelect(id as LocationFilter)}
      />

      <div
        role="tabpanel"
        id={`inventory-panel-${selected}`}
        aria-labelledby={`inventory-tab-${selected}`}
        className="inventory-groups"
      >
        {groups.length === 0 ? (
          <div className="inventory-none">
            {trimmed ? (
              <>
                <p>No items match “{trimmed}”.</p>
                <Button variant="secondary" onClick={() => setQuery('')}>
                  Clear search
                </Button>
              </>
            ) : (
              <>
                <p>Nothing in the {LOCATION_LABELS[selected as Location].toLowerCase()} yet.</p>
                <p className="muted">Tap + to add something.</p>
              </>
            )}
          </div>
        ) : (
          groups.map((g) => (
            <section
              key={g.location}
              className="inventory-group"
              aria-labelledby={`group-${g.location}`}
            >
              <div className="inventory-group-head">
                <h2 id={`group-${g.location}`}>{LOCATION_LABELS[g.location]}</h2>
                <span>{itemCount(g.items.length)}</span>
              </div>
              <ul className="card card-rows" aria-label={`${LOCATION_LABELS[g.location]} items`}>
                {g.items.map(renderRow)}
              </ul>
            </section>
          ))
        )}
      </div>
      {ui}
    </>
  );
}
