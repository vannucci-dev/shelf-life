import type { IsoDate, Item } from '../domain';
import { DaysTile, StatusChip, type TileText, type TileTone } from '../ui';
import { describeExpiry, type ExpiryDescription } from './describeExpiry';
import { LOCATION_LABELS } from './locations';

interface Props {
  item: Item;
  today: IsoDate;
  soonDays: number;
  /** Show the item's location, for lists that span locations. */
  showLocation?: boolean;
  /** "Added by Ben", for an item another household member added (Req 11.13). */
  addedBy?: string | null;
  onOpen: (item: Item) => void;
  onStep: (item: Item, delta: 1 | -1) => void;
}

function formatQuantity(item: Item): string {
  const qty = item.quantity ?? 0;
  return item.unit ? `${qty} ${item.unit}` : String(qty);
}

/** The tile's colour and, for a past best-before date, its wording (amber "Past", not red). */
function tileFor(expiry: ExpiryDescription): { tone: TileTone; text?: TileText } {
  if (expiry.status === 'expiring_soon') return { tone: 'soon' };
  if (expiry.status === 'expired') {
    return expiry.badge === 'Past best before'
      ? { tone: 'soon', text: { big: null, small: 'Past' } }
      : { tone: 'expired' };
  }
  return { tone: 'neutral' };
}

/** One item: day tile, name, expiry line and, when it has a quantity, a stepper (Req 1.5). */
export function ItemRow({
  item,
  today,
  soonDays,
  showLocation = false,
  addedBy = null,
  onOpen,
  onStep,
}: Props) {
  const expiry = describeExpiry(item, today, soonDays);
  const where = showLocation ? LOCATION_LABELS[item.location] : null;
  const tile = tileFor(expiry);
  return (
    <li className="item-row" data-status={expiry.status ?? 'none'}>
      <button type="button" className="item-main" onClick={() => onOpen(item)}>
        <DaysTile date={expiry.iso} today={today} tone={tile.tone} text={tile.text} />
        <span className="item-text">
          <span className="item-name">{item.name}</span>
          {(expiry.badge || expiry.date || where || addedBy) && (
            <span className="item-expiry">
              {expiry.badge && (
                <StatusChip tone={tile.tone === 'expired' ? 'expired' : 'soon'}>
                  {expiry.badge}
                </StatusChip>
              )}
              {expiry.date && <span className="item-date">{expiry.date}</span>}
              {where && <span className="item-location">{where}</span>}
              {addedBy && <span className="item-added-by">{addedBy}</span>}
            </span>
          )}
        </span>
      </button>
      {item.quantity !== undefined && (
        <div className="stepper" role="group" aria-label={`Quantity of ${item.name}`}>
          <button
            type="button"
            aria-label={`One less ${item.name}`}
            disabled={item.quantity <= 0}
            onClick={() => onStep(item, -1)}
          >
            −
          </button>
          <output aria-live="polite">{formatQuantity(item)}</output>
          <button
            type="button"
            aria-label={`One more ${item.name}`}
            onClick={() => onStep(item, 1)}
          >
            +
          </button>
        </div>
      )}
    </li>
  );
}
