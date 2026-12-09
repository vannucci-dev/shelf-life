import { useEffect, useState, type ReactNode } from 'react';
import type { FinishReason } from '../db';
import { LOCATIONS, toLocalIsoDate, type Item, type Location } from '../domain';
import { useAddedBy } from '../household/members';
import { ItemForm, type ItemFormValues } from './ItemForm';
import { ItemRow } from './ItemRow';
import { LOCATION_LABELS } from './locations';
import { useRepository } from './repositoryContext';
import { BottomSheet } from '../ui';

/** Entries that share a name, shown together (Req 6.3). */
export interface ItemGroup {
  key: string;
  name: string;
  items: readonly Item[];
}

type Panel = { kind: 'edit'; item: Item } | { kind: 'used-up'; item: Item } | null;

const FINISHED_MESSAGE: Record<FinishReason, string> = {
  consumed: 'marked as used up',
  discarded: 'marked as thrown away',
};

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
  const repo = useRepository();
  const addedBy = useAddedBy();
  const [panel, setPanel] = useState<Panel>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const today = toLocalIsoDate();

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 4000);
    return () => clearTimeout(timer);
  }, [notice]);

  const close = () => setPanel(null);

  async function save(item: Item, values: ItemFormValues) {
    // The location changes through "Move to", not the form.
    const { name, quantity, unit, expiry_date, expiry_kind, opened_at, notes } = values;
    const updated = await repo.items.update(item.id, {
      name,
      quantity,
      unit,
      expiry_date,
      expiry_kind,
      opened_at,
      notes,
    });
    refresh();
    if (updated.quantity === 0 && item.quantity !== 0) setPanel({ kind: 'used-up', item: updated });
    else close();
  }

  async function move(item: Item, to: Location) {
    await repo.items.move(item.id, to);
    close();
    refresh();
    setNotice(`${item.name} moved to the ${LOCATION_LABELS[to].toLowerCase()}`);
  }

  async function finish(item: Item, reason: FinishReason) {
    await repo.items.finish(item.id, reason);
    close();
    refresh();
    setNotice(`${item.name} ${FINISHED_MESSAGE[reason]}`);
  }

  async function step(item: Item, delta: 1 | -1) {
    const next = Math.max(0, (item.quantity ?? 0) + delta);
    const updated = await repo.items.update(item.id, { quantity: next });
    refresh();
    if (next === 0) setPanel({ kind: 'used-up', item: updated });
  }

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
        onOpen={(i) => setPanel({ kind: 'edit', item: i })}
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

      {notice && (
        <div className="toast" role="status">
          {notice}
        </div>
      )}

      {panel?.kind === 'edit' && (
        <BottomSheet title={`Edit ${panel.item.name}`} onClose={close}>
          {addedBy(panel.item) && (
            <p className="muted item-added-by-line">{addedBy(panel.item)!.text}</p>
          )}
          <ItemForm
            item={panel.item}
            defaultLocation={panel.item.location}
            submitLabel="Save"
            onSubmit={(values) => save(panel.item, values)}
            onCancel={close}
          />
          <section className="sheet-section" aria-label="Move to">
            <h3>Move to</h3>
            <div className="chip-row">
              {LOCATIONS.filter((l) => l !== panel.item.location).map((l) => (
                <button
                  key={l}
                  type="button"
                  className="chip"
                  onClick={() => void move(panel.item, l)}
                >
                  {LOCATION_LABELS[l]}
                </button>
              ))}
            </div>
          </section>
          <section className="sheet-section" aria-label="Finished with it">
            <h3>Finished with it?</h3>
            <div className="chip-row">
              <button
                type="button"
                className="button"
                onClick={() => void finish(panel.item, 'consumed')}
              >
                Used
              </button>
              <button
                type="button"
                className="button danger"
                onClick={() => void finish(panel.item, 'discarded')}
              >
                Thrown away
              </button>
            </div>
          </section>
        </BottomSheet>
      )}

      {panel?.kind === 'used-up' && (
        <BottomSheet title={`Used up ${panel.item.name}?`} role="alertdialog" onClose={close}>
          <p className="muted">The quantity is now zero.</p>
          <div className="chip-row">
            <button
              type="button"
              className="button"
              onClick={() => void finish(panel.item, 'consumed')}
            >
              Yes, used up
            </button>
            <button
              type="button"
              className="button danger"
              onClick={() => void finish(panel.item, 'discarded')}
            >
              Thrown away
            </button>
            <button type="button" className="button secondary" onClick={close}>
              Keep it
            </button>
          </div>
        </BottomSheet>
      )}
    </>
  );
}
