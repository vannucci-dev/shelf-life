import { useCallback, useEffect, useState, type ReactNode } from 'react';
import type { FinishReason } from '../db';
import { LOCATIONS, type Item, type Location } from '../domain';
import { useAddedBy } from '../household/members';
import { BottomSheet } from '../ui';
import { ItemForm, type ItemFormValues } from './ItemForm';
import { LOCATION_LABELS } from './locations';
import { useRepository } from './repositoryContext';

type Panel = { kind: 'edit'; item: Item } | { kind: 'used-up'; item: Item } | null;

interface Notice {
  text: string;
  /** Puts things back; shows an Undo button on the toast. */
  undo?: () => Promise<void>;
}

const FINISHED_MESSAGE: Record<FinishReason, string> = {
  consumed: 'marked as used up',
  discarded: 'marked as thrown away',
};

/** How long a toast stays up; longer when it offers Undo. */
const NOTICE_MS = 4000;
const UNDO_NOTICE_MS = 6000;

/**
 * The item sheets (edit, move, finish, and "Used up?" at zero) and the toast,
 * shared by every list of items: Inventory, Search and Home (Req 1.2–1.6).
 * Render `ui` once next to the list.
 */
export function useItemSheets(refresh: () => void) {
  const repo = useRepository();
  const addedBy = useAddedBy();
  const [panel, setPanel] = useState<Panel>(null);
  const [notice, setNotice] = useState<Notice | null>(null);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), notice.undo ? UNDO_NOTICE_MS : NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  const close = () => setPanel(null);
  const open = useCallback((item: Item) => setPanel({ kind: 'edit', item }), []);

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
    setNotice({ text: `${item.name} moved to the ${LOCATION_LABELS[to].toLowerCase()}` });
  }

  /** Marks an item used up or thrown away. `undoable` adds Undo to the toast. */
  const finish = useCallback(
    async (item: Item, reason: FinishReason, undoable = false) => {
      await repo.items.finish(item.id, reason);
      setPanel(null);
      refresh();
      setNotice({
        text: `${item.name} ${FINISHED_MESSAGE[reason]}`,
        undo: undoable
          ? async () => {
              await repo.items.restore(item.id);
              refresh();
            }
          : undefined,
      });
    },
    [repo, refresh],
  );

  const step = useCallback(
    async (item: Item, delta: 1 | -1) => {
      const next = Math.max(0, (item.quantity ?? 0) + delta);
      const updated = await repo.items.update(item.id, { quantity: next });
      refresh();
      if (next === 0) setPanel({ kind: 'used-up', item: updated });
    },
    [repo, refresh],
  );

  const ui: ReactNode = (
    <>
      {notice && (
        <div className="toast" role="status">
          {notice.text}
          {notice.undo && (
            <button
              type="button"
              className="toast-action"
              onClick={() => {
                const undo = notice.undo!;
                setNotice(null);
                void undo();
              }}
            >
              Undo
            </button>
          )}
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

  return { open, step, finish, ui };
}
