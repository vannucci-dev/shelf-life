import type { IsoDate, Item } from '../domain';
import { describeExpiry } from './describeExpiry';
import { formatQuantity, pillFor } from './itemText';

interface Props {
  item: Item;
  today: IsoDate;
  soonDays: number;
  /** "Added by Ben", for an item another household member added (Req 11.13). */
  addedBy?: string | null;
  onOpen: (item: Item) => void;
}

/**
 * One item on Inventory: an initial tile, the name over its quantity and who
 * added it, and the expiry pill. Tapping opens the item detail sheet, where the
 * quantity stepper and the other actions live (Req 1.3–1.6).
 */
export function ItemRow({ item, today, soonDays, addedBy = null, onOpen }: Props) {
  const expiry = describeExpiry(item, today, soonDays);
  const pill = pillFor(expiry, today);
  const meta = [formatQuantity(item), addedBy && addedBy.replace(/^Added/, 'added')]
    .filter(Boolean)
    .join(' · ');
  return (
    <li className="row inventory-row" data-status={expiry.status ?? 'none'}>
      <button type="button" className="row-main" onClick={() => onOpen(item)}>
        <span className="initial-tile" aria-hidden="true">
          {item.name.trim().charAt(0).toUpperCase()}
        </span>
        <span className="row-text">
          <span className="row-title">{item.name}</span>
          {meta && <span className="row-meta">{meta}</span>}
          {expiry.date && <span className="visually-hidden">{expiry.date}</span>}
        </span>
        {pill && <span className={`expiry-pill pill-${pill.tone}`}>{pill.text}</span>}
      </button>
    </li>
  );
}
