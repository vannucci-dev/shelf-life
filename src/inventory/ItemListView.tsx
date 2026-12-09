import type { ReactNode } from 'react';
import { toLocalIsoDate, type Item } from '../domain';
import { useAddedBy } from '../household/members';
import { ItemRow } from './ItemRow';
import { useItemSheets } from './useItemSheets';

/** Entries that share a name, shown together (Req 6.3). */
export interface ItemGroup {
  key: string;
  name: string;
  items: readonly Item[];
}

interface Props {
  /** Items to show, already sorted. Null while loading. */
  items: readonly Item[] | null;
  soonDays: number;
  /** Reloads `items` after a write. */
  refresh: () => void;
  /** Accessible name of the list, e.g. "Fridge items". */
  listLabel: string;
  /** Shown when `items` is empty. */
  empty: ReactNode;
  /** Show each item's location on its row, for lists that span locations. */
  showLocation?: boolean;
  /** The same items in groups. Groups of two or more get a heading with the entry count. */
  groups?: readonly ItemGroup[] | null;
}

/**
 * A list of item rows with the edit, move, quantity and finish actions (Req 1.2–1.6).
 * Shared by the per-location inventory, Search and the Home list. Adding lives in
 * the Add food sheet behind the bottom bar's + button.
 */
export function ItemListView({
  items,
  soonDays,
  refresh,
  listLabel,
  empty,
  showLocation = false,
  groups,
}: Props) {
  const addedBy = useAddedBy();
  const { open, step, ui } = useItemSheets(refresh);
  const today = toLocalIsoDate();

  const renderRow = (item: Item) => {
    // Rows name other people only; your own items stay uncluttered.
    const by = addedBy(item);
    return (
      <ItemRow
        key={item.id}
        item={item}
        today={today}
        soonDays={soonDays}
        showLocation={showLocation}
        addedBy={by && !by.mine ? by.text : null}
        onOpen={open}
        onStep={(i, d) => void step(i, d)}
      />
    );
  };

  return (
    <>
      {items === null ? null : items.length === 0 ? (
        <div className="empty-state">{empty}</div>
      ) : (
        <ul className="item-list" aria-label={listLabel}>
          {groups
            ? groups.map((group) =>
                group.items.length === 1 ? (
                  renderRow(group.items[0]!)
                ) : (
                  <li key={group.key} className="item-group">
                    <h3 className="item-group-heading" id={`group-${group.items[0]!.id}`}>
                      {group.name} <span className="muted">· {group.items.length} entries</span>
                    </h3>
                    <ul className="item-list" aria-labelledby={`group-${group.items[0]!.id}`}>
                      {group.items.map(renderRow)}
                    </ul>
                  </li>
                ),
              )
            : items.map(renderRow)}
        </ul>
      )}
      {ui}
    </>
  );
}
