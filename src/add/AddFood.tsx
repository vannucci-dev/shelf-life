import { useEffect, useState } from 'react';
import { toLocalIsoDate, type Item, type Location } from '../domain';
import { useAddedBy } from '../household/members';
import { ItemForm, type ItemFormValues } from '../inventory/ItemForm';
import { LOCATION_LABELS } from '../inventory/locations';
import { useRepository } from '../inventory/repositoryContext';
import { useInventory } from '../inventory/useInventory';
import { BarcodeIcon, BottomSheet, CameraIcon, PencilIcon, Row } from '../ui';

interface Props {
  open: boolean;
  /** The location the manual form starts on: the Inventory tab that was open, or the fridge. */
  defaultLocation: Location;
  /** Opens straight on the item form (Home's "Add it yourself"). */
  startManual?: boolean;
  onClose: () => void;
  onScan: () => void;
  onPhoto: () => void;
}

function timeOf(iso: string): string {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** Items added today, newest first (AddItem board, "Added today"). */
function addedToday(items: readonly Item[] | null, today: string): Item[] {
  if (!items) return [];
  return items
    .filter((i) => toLocalIsoDate(new Date(i.created_at)) === today)
    .sort((a, b) => (a.created_at < b.created_at ? 1 : -1))
    .slice(0, 5);
}

/**
 * The Add food sheet behind the bottom bar's + (AddItem board, design §11.3):
 * Scan barcode first, then Add it yourself and Use a photo, then what was added today.
 * "Add it yourself" swaps the sheet for the item form.
 */
export function AddFood({
  open,
  defaultLocation,
  startManual = false,
  onClose,
  onScan,
  onPhoto,
}: Props) {
  const repo = useRepository();
  const addedBy = useAddedBy();
  const { items } = useInventory();
  const [manualChosen, setManual] = useState(false);
  const manual = manualChosen || startManual;
  const [notice, setNotice] = useState<string | null>(null);
  const today = toLocalIsoDate();

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 4000);
    return () => clearTimeout(timer);
  }, [notice]);

  function close() {
    setManual(false);
    onClose();
  }

  async function add(values: ItemFormValues) {
    const created = await repo.items.create({
      name: values.name,
      location: values.location,
      quantity: values.quantity ?? undefined,
      unit: values.unit ?? undefined,
      expiry_date: values.expiry_date ?? undefined,
      expiry_kind: values.expiry_kind,
      opened_at: values.opened_at ?? undefined,
      notes: values.notes ?? undefined,
    });
    close();
    setNotice(`${created.name} added to the ${LOCATION_LABELS[created.location].toLowerCase()}`);
  }

  const recent = addedToday(items, today);

  return (
    <>
      {open && manual && (
        <BottomSheet title="Add item" onClose={close}>
          <ItemForm
            defaultLocation={defaultLocation}
            submitLabel="Add"
            onSubmit={add}
            onCancel={close}
          />
        </BottomSheet>
      )}
      {open && !manual && (
        <BottomSheet title="Add food" onClose={close} closeButton className="sheet-tall">
          <div className="add-food">
            <button
              type="button"
              className="add-scan"
              onClick={() => {
                setManual(false);
                onScan();
              }}
            >
              <span className="add-scan-icon">
                <BarcodeIcon />
              </span>
              <span className="add-scan-text">
                <span className="add-scan-title">Scan barcode</span>
                <span className="add-scan-sub">Fastest for packaged food</span>
              </span>
            </button>
            <div className="add-options">
              <button type="button" className="add-option" onClick={() => setManual(true)}>
                <PencilIcon />
                <span className="add-option-text">
                  <span className="add-option-title">Add it yourself</span>
                  <span className="add-option-sub">Fresh food, leftovers</span>
                </span>
              </button>
              <button type="button" className="add-option" onClick={onPhoto}>
                <CameraIcon />
                <span className="add-option-text">
                  <span className="add-option-title">Use a photo</span>
                  <span className="add-option-sub">Reads label and date</span>
                </span>
              </button>
            </div>
            {recent.length > 0 && (
              <section aria-labelledby="added-today" className="added-today">
                <h3 id="added-today">Added today</h3>
                <div className="card card-plain card-rows">
                  {recent.map((item) => {
                    const by = addedBy(item);
                    const who = by && !by.mine ? `${by.text.replace(/^Added by /, '')} at ` : '';
                    return (
                      <Row
                        key={item.id}
                        leading={
                          <span className="initial-tile" aria-hidden="true">
                            {item.name.charAt(0).toUpperCase()}
                          </span>
                        }
                        title={item.name}
                        meta={`${LOCATION_LABELS[item.location]} · ${who}${timeOf(item.created_at)}`}
                      />
                    );
                  })}
                </div>
              </section>
            )}
          </div>
        </BottomSheet>
      )}
      {notice && (
        <div className="toast" role="status">
          {notice}
        </div>
      )}
    </>
  );
}
