import { useCallback, useEffect, useState, type ReactNode } from 'react';
import type { FinishReason } from '../db';
import { LOCATIONS, toLocalIsoDate, type Item, type Location } from '../domain';
import { useAddedBy } from '../household/members';
import { BottomSheet, CheckIcon } from '../ui';
import { ItemDetail } from './ItemDetail';
import { ItemForm, type ItemFormValues } from './ItemForm';
import { QuantitySheet } from './QuantitySheet';
import { LOCATION_LABELS } from './locations';
import { useRepository } from './repositoryContext';

/** Which view of the item sheet is up: its detail, the full form, the location picker or the amount. */
type View = 'detail' | 'edit' | 'move' | 'quantity';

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

/** The item with this id, kept current as it changes (sync included). */
function useLiveItem(id: string | null): Item | null {
  const repo = useRepository();
  const [item, setItem] = useState<Item | null>(null);
  useEffect(() => {
    if (!id) return;
    return repo.watch(
      () => repo.items.get(id),
      (found) => setItem(found ?? null),
    );
  }, [repo, id]);
  return item && item.id === id ? item : null;
}

/**
 * The item detail sheet (board ItemDetail), with its form and location picker,
 * the "<item> is finished?" sheet at zero (board ItemUsedUp), and the toast.
 * Shared by Inventory and Home (Req 1.3–1.6). Render `ui` once next to the list.
 */
export function useItemSheets(refresh: () => void) {
  const repo = useRepository();
  const addedBy = useAddedBy();
  const [openId, setOpenId] = useState<string | null>(null);
  const [view, setView] = useState<View>('detail');
  const [zero, setZero] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [soonDays, setSoonDays] = useState<number | null>(null);
  const item = useLiveItem(openId);
  const today = toLocalIsoDate();

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), notice.undo ? UNDO_NOTICE_MS : NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    if (openId === null) return;
    let active = true;
    void repo.settings.get().then((s) => active && setSoonDays(s.expiring_soon_days));
    return () => {
      active = false;
    };
  }, [repo, openId]);

  const close = useCallback(() => {
    setOpenId(null);
    setView('detail');
    setZero(false);
  }, []);

  const open = useCallback((target: Item) => {
    setOpenId(target.id);
    setView('detail');
    setZero(false);
  }, []);

  async function save(target: Item, values: ItemFormValues) {
    // The location changes through "Where", not the form.
    const { name, quantity, unit, expiry_date, expiry_kind, opened_at, notes } = values;
    const updated = await repo.items.update(target.id, {
      name,
      quantity,
      unit,
      expiry_date,
      expiry_kind,
      opened_at,
      notes,
    });
    refresh();
    setView('detail');
    if (updated.quantity === 0 && target.quantity !== 0) setZero(true);
  }

  async function move(target: Item, to: Location) {
    if (to !== target.location) {
      await repo.items.move(target.id, to);
      refresh();
      setNotice({ text: `${target.name} moved to the ${LOCATION_LABELS[to].toLowerCase()}` });
    }
    setView('detail');
  }

  /** Marks an item used up or thrown away. `undoable` adds Undo to the toast. */
  const finish = useCallback(
    async (target: Item, reason: FinishReason, undoable = false) => {
      await repo.items.finish(target.id, reason);
      close();
      refresh();
      setNotice({
        text: `${target.name} ${FINISHED_MESSAGE[reason]}`,
        undo: undoable
          ? async () => {
              await repo.items.restore(target.id);
              refresh();
            }
          : undefined,
      });
    },
    [repo, refresh, close],
  );

  async function step(target: Item, delta: number) {
    const next = Math.max(0, Math.round(((target.quantity ?? 0) + delta) * 1000) / 1000);
    await repo.items.update(target.id, { quantity: next });
    refresh();
    if (next === 0) setZero(true);
  }

  async function setAmount(target: Item, quantity: number, unit: string | null) {
    await repo.items.update(target.id, { quantity, unit });
    refresh();
    setView('detail');
    if (quantity === 0 && target.quantity !== 0) setZero(true);
  }

  async function toggleOpened(target: Item) {
    await repo.items.update(target.id, { opened_at: target.opened_at ? null : today });
    refresh();
  }

  const by = item ? addedBy(item) : null;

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

      {item && soonDays !== null && view === 'detail' && (
        <BottomSheet
          title={item.name}
          onClose={close}
          closeButton
          className="sheet-tall item-detail"
        >
          <ItemDetail
            item={item}
            today={today}
            soonDays={soonDays}
            addedBy={by}
            onStep={(d) => void step(item, d)}
            onQuantity={() => setView('quantity')}
            onToggleOpened={() => void toggleOpened(item)}
            onMove={() => setView('move')}
            onEdit={() => setView('edit')}
            onFinish={(reason) => void finish(item, reason)}
          />
        </BottomSheet>
      )}

      {item && view === 'edit' && (
        // The X takes focus first, so iOS doesn't open the keyboard on Name and hide the other fields.
        <BottomSheet title={`Edit ${item.name}`} onClose={() => setView('detail')} closeButton>
          <ItemForm
            item={item}
            defaultLocation={item.location}
            submitLabel="Save"
            onSubmit={(values) => save(item, values)}
            onCancel={() => setView('detail')}
          />
        </BottomSheet>
      )}

      {item && view === 'quantity' && (
        <BottomSheet title={item.name} onClose={() => setView('detail')} closeButton>
          <QuantitySheet
            item={item}
            onSave={(quantity, unit) => setAmount(item, quantity, unit)}
            onCancel={() => setView('detail')}
          />
        </BottomSheet>
      )}

      {item && view === 'move' && (
        <BottomSheet title={`Move ${item.name}`} onClose={() => setView('detail')} closeButton>
          <ul className="card card-rows move-list" aria-label="Locations">
            {LOCATIONS.map((l) => (
              <li key={l} className="row">
                <button
                  type="button"
                  className="row-main"
                  aria-current={l === item.location ? 'true' : undefined}
                  onClick={() => void move(item, l)}
                >
                  <span className="row-text">
                    <span className="row-title">{LOCATION_LABELS[l]}</span>
                  </span>
                  {l === item.location && <CheckIcon size={20} />}
                </button>
              </li>
            ))}
          </ul>
        </BottomSheet>
      )}

      {item && zero && (
        <BottomSheet
          title={`${item.name} is finished?`}
          role="alertdialog"
          onClose={() => setZero(false)}
          className="finished-sheet"
        >
          <p className="muted">Quantity is now 0. Did you use it up or throw it away?</p>
          <div className="sheet-buttons">
            <button
              type="button"
              className="button block"
              onClick={() => void finish(item, 'consumed')}
            >
              Used it up
            </button>
            <button
              type="button"
              className="button danger block"
              onClick={() => void finish(item, 'discarded')}
            >
              Threw it away
            </button>
            <button type="button" className="button secondary block" onClick={() => setZero(false)}>
              Keep it at 0
            </button>
          </div>
        </BottomSheet>
      )}
    </>
  );

  return { open, finish, ui };
}
