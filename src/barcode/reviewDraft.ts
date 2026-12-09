import type { NewItem, OverrideInput } from '../db';
import {
  defaultLocationFor,
  estimateExpiry,
  type ExpiryKind,
  type Item,
  type Location,
  type ShelfLifeRule,
} from '../domain';
import type { LookupResult, ProductDetails } from './lookup';
import { parsePackSize } from './quantityText';

/**
 * The editable draft for one scanned code on the review screen (Req 9.2, 9.4,
 * 9.6), and how it becomes repository writes. Kept free of React so the rules
 * are easy to test.
 */

export type DatedKind = Exclude<ExpiryKind, 'none'>;

export interface Draft {
  name: string;
  category: string;
  location: Location;
  /** Form text, so a half-typed number survives. */
  quantity: string;
  unit: string;
  expiry_date: string;
  expiry_kind: DatedKind;
  /** With a matching active item (Req 9.4): add to it, or add a separate entry. */
  mode: 'new' | 'increment';
}

/** Where things go when nothing says otherwise. */
const FALLBACK_LOCATION: Location = 'pantry';

function detailsOf(lookup: LookupResult): ProductDetails | undefined {
  return lookup.status === 'found' ? lookup.details : undefined;
}

/**
 * The first draft for a code scanned `count` times. A matching active item
 * defaults to "+1 quantity", the usual case for restocking a staple.
 */
export function initialDraft(
  lookup: LookupResult,
  count: number,
  matches: readonly Item[],
  rules: readonly ShelfLifeRule[],
): Draft {
  const details = detailsOf(lookup);
  const match = matches[0];
  const location =
    details?.location ??
    match?.location ??
    defaultLocationFor(rules, details?.category) ??
    FALLBACK_LOCATION;
  const size = parsePackSize(details?.quantity_text);
  return {
    name: details?.name ?? '',
    category: details?.category ?? match?.category ?? '',
    location,
    quantity: String(size ? round(size.quantity * count) : count),
    unit: size?.unit ?? '',
    expiry_date: '',
    expiry_kind: 'best_before',
    mode: match ? 'increment' : 'new',
  };
}

function round(n: number) {
  return Math.round(n * 1000) / 1000;
}

/**
 * The quantity a matching item will have after "+1 quantity": one pack size per
 * scan when the units agree ("415 g" + 415 g), otherwise one more per scan.
 */
export function incrementedQuantity(
  match: Pick<Item, 'quantity' | 'unit'>,
  quantityText: string | undefined,
  count: number,
): number {
  const size = parsePackSize(quantityText);
  const sameUnit = !!size && !!match.unit && size.unit.toLowerCase() === match.unit.toLowerCase();
  const step = sameUnit ? size.quantity : 1;
  const current = match.quantity ?? step;
  return round(current + step * count);
}

/** The "Estimate" button's date for this draft, if the category has a rule (Req 4.1). */
export function estimateFor(
  draft: Pick<Draft, 'category' | 'location'>,
  rules: readonly ShelfLifeRule[],
  today: string,
): string | undefined {
  return estimateExpiry(rules, draft.category || undefined, draft.location, today);
}

/** "5012345678900" → "5 012345 678900", as printed under an EAN-13. */
export function formatBarcode(code: string): string {
  return code.length === 13 ? `${code[0]} ${code.slice(1, 7)} ${code.slice(7)}` : code;
}

/**
 * The name an item scanned offline gets until its barcode is looked up
 * (ReviewOffline board: "Name comes when online"). `useWaitingNames` replaces it.
 */
export function waitingName(code: string): string {
  return `Barcode ${formatBarcode(code)}`;
}

export type DraftProblem = 'name' | 'quantity';

export function validateDraft(draft: Draft): DraftProblem | null {
  if (draft.mode === 'increment') return null;
  if (!draft.name.trim()) return 'name';
  const q = draft.quantity.trim();
  if (q && (!Number.isFinite(Number(q)) || Number(q) < 0)) return 'quantity';
  return null;
}

export function toNewItem(code: string, draft: Draft): NewItem {
  const q = draft.quantity.trim();
  const item: NewItem = {
    name: draft.name.trim(),
    location: draft.location,
    product_id: code,
    source: 'barcode',
    expiry_kind: draft.expiry_date ? draft.expiry_kind : 'none',
  };
  if (q) item.quantity = Number(q);
  if (draft.unit.trim()) item.unit = draft.unit.trim();
  if (draft.expiry_date) item.expiry_date = draft.expiry_date;
  if (draft.category) item.category = draft.category;
  return item;
}

/**
 * The override to remember for this code, if any (Req 9.3): always when the
 * lookup found nothing, otherwise only when the user corrected the name, type
 * or usual location, so the next scan pre-fills their answer.
 */
export function overrideFor(
  code: string,
  lookup: LookupResult,
  initial: Draft,
  draft: Draft,
): OverrideInput | null {
  if (draft.mode === 'increment') return null;
  const name = draft.name.trim();
  const override: OverrideInput = { barcode: code, name, default_location: draft.location };
  if (draft.category) override.category = draft.category;
  if (lookup.status !== 'found') return override;
  const changed =
    name !== initial.name.trim() ||
    draft.category !== initial.category ||
    draft.location !== initial.location;
  return changed ? override : null;
}
