import { toLocalIsoDate, type Item } from '../domain';
import { useAddedBy } from '../household/members';
import { LOCATION_LABELS } from '../inventory/locations';
import { useInventory } from '../inventory/useInventory';
import { BarcodeIcon, BottomSheet, CameraIcon, PencilIcon, Row } from '../ui';

interface Props {
  open: boolean;
  onClose: () => void;
  onScan: () => void;
  /** Add it yourself (ManualAdd board). */
  onManual: () => void;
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
 * Each option leaves the sheet for its own full screen (task 28).
 */
export function AddFood({ open, onClose, onScan, onManual, onPhoto }: Props) {
  const addedBy = useAddedBy();
  const { items } = useInventory();
  const today = toLocalIsoDate();
  const recent = addedToday(items, today);

  return (
    <>
      {open && (
        <BottomSheet title="Add food" onClose={onClose} closeButton className="sheet-tall">
          <div className="add-food">
            <button type="button" className="add-scan" onClick={onScan}>
              <span className="add-scan-icon">
                <BarcodeIcon />
              </span>
              <span className="add-scan-text">
                <span className="add-scan-title">Scan barcode</span>
                <span className="add-scan-sub">Fastest for packaged food</span>
              </span>
            </button>
            <div className="add-options">
              <button type="button" className="add-option" onClick={onManual}>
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
    </>
  );
}
