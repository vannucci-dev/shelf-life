import {
  SHELF_LIFE_RULES,
  daysBetween,
  expiryStatus,
  formatShortDate,
  normaliseQuantity,
  resolveExpiry,
  toLocalIsoDate,
  type IsoDate,
  type Item,
  type ItemSource,
} from '../domain';
import { tileText } from '../ui/tileText';
import type { ExpiryDescription } from './describeExpiry';

/* Words for Inventory rows and the item detail sheet (task 27). */

export type PillTone = 'fresh' | 'soon' | 'expired';

/** The quantity as a row shows it: "500 g", "2", or nothing when it isn't set. */
export function formatQuantity(item: Pick<Item, 'quantity' | 'unit'>): string | null {
  if (item.quantity === undefined) return null;
  // Older items keep free-text units: "75 Gr" reads as "75 g".
  const { quantity, unit } = normaliseQuantity(item.quantity, item.unit);
  const amount = String(Math.round(quantity * 1000) / 1000);
  return unit ? `${amount} ${unit}` : amount;
}

/**
 * The pill on the right of a row (Inventory board): "1 day", "6 days", "Mar 2027",
 * amber "Past best before" in a best-before grace, red "Expired". Null with no date.
 */
export function pillFor(
  expiry: ExpiryDescription,
  today: IsoDate,
): { tone: PillTone; text: string } | null {
  if (!expiry.status || !expiry.iso) return null;
  if (expiry.status === 'expired') return { tone: 'expired', text: 'Expired' };
  if (expiry.status === 'past_best_before') return { tone: 'soon', text: 'Past best before' };
  const t = tileText(expiry.iso, today);
  const text = t.big ? `${t.big} ${t.small}` : t.small;
  return { tone: expiry.status === 'expiring_soon' ? 'soon' : 'fresh', text };
}

export type BannerTone = 'fresh' | 'soon' | 'expired' | 'none';

export interface Banner {
  tone: BannerTone;
  title: string;
  sub: string | null;
  iso: IsoDate | null;
  past: boolean;
}

function relative(iso: IsoDate, today: IsoDate): string {
  const days = daysBetween(today, iso);
  if (days === 0) return 'today, ';
  if (days === 1) return 'tomorrow, ';
  if (days === -1) return 'yesterday, ';
  return '';
}

/** The coloured card at the top: the date that matters, in words, and why (ItemDetail board). */
export function expiryBanner(item: Item, today: IsoDate, soonDays: number): Banner {
  const resolved = resolveExpiry(item, SHELF_LIFE_RULES);
  if (!resolved) {
    return {
      tone: 'none',
      title: 'No date',
      sub: item.expiry_kind === 'none' ? null : 'Add one and we’ll remind you before it goes off',
      iso: null,
      past: false,
    };
  }
  const status = expiryStatus({ ...item, effective_expiry: resolved.date }, today, soonDays);
  const opened = resolved.basis === 'opened';
  const prefix =
    opened || item.expiry_kind === 'use_by'
      ? 'Use by'
      : item.expiry_kind === 'best_before'
        ? 'Best before'
        : 'Good until';
  const date = formatShortDate(resolved.date, { estimated: resolved.estimated, reference: today });
  const title = `${prefix} ${relative(resolved.date, today)}${date}`;

  let sub: string | null = null;
  if (status === 'expired') sub = 'Past its date, so best not to eat it';
  else if (status === 'past_best_before') sub = 'Usually still fine. Check it before eating';
  else if (opened) sub = 'Opened, so we moved the date forward';
  else if (resolved.estimated) sub = 'Our estimate from the usual shelf life';

  const tone: BannerTone =
    status === 'expired'
      ? 'expired'
      : status === 'expiring_soon' || status === 'past_best_before'
        ? 'soon'
        : 'fresh';
  return { tone, title, sub, iso: resolved.date, past: status === 'past_best_before' };
}

export const DATE_LABELS: Record<Item['expiry_kind'], string> = {
  use_by: 'Use by',
  best_before: 'Best before',
  estimated: 'Estimated date',
  none: 'Expiry date',
};

export function dateValue(item: Item, today: IsoDate): string {
  if (!item.expiry_date || item.expiry_kind === 'none') return 'Not set';
  const date = formatShortDate(item.expiry_date, { reference: today });
  return item.expiry_kind === 'estimated' ? `About ${date}` : `${date} on the pack`;
}

export const SOURCE_WORDS: Record<ItemSource, string> = {
  barcode: 'scanned',
  photo: 'from a photo',
  manual: 'typed in',
};

/** "today at 9:14", "yesterday at 18:02", "on 3 Dec". */
export function addedWhen(createdAt: string, today: IsoDate): string {
  const at = new Date(createdAt);
  if (Number.isNaN(at.getTime())) return '';
  const day = toLocalIsoDate(at);
  const time = `${at.getHours()}:${String(at.getMinutes()).padStart(2, '0')}`;
  const days = daysBetween(day, today);
  if (days === 0) return `today at ${time}`;
  if (days === 1) return `yesterday at ${time}`;
  return `on ${formatShortDate(day, { reference: today })}`;
}
