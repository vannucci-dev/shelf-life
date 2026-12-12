import type { ItemPatch, NewItem, OverrideInput } from '../db';
import {
  defaultLocationFor,
  estimateExpiry,
  guessCategory,
  type ExpiryKind,
  type IsoDate,
  type Item,
  type Location,
  type ShelfLifeRule,
} from '../domain';
import type { LookupResult, ProductDetails } from './lookup';
import { parsePackSize } from './quantityText';

/**
 * The editable draft for one scanned code in the item sheet that opens after
 * each scan (Req 9.2, 9.4), and how it becomes repository writes. Kept free of
 * React so the rules are easy to test.
 */

export interface Draft {
  name: string;
  category: string;
  location: Location;
  /** Form text, so a half-typed number survives. */
  quantity: string;
  unit: string;
  /** '' with `expiry_kind` 'none'. */
  expiry_date: string;
  expiry_kind: ExpiryKind;
  /** With a matching active item (Req 9.4): add to it, or add a separate batch. */
  mode: 'new' | 'increment';
}

/** Where things go when nothing says otherwise. */
const FALLBACK_LOCATION: Location = 'pantry';

function detailsOf(lookup: LookupResult): ProductDetails | undefined {
  return lookup.status === 'found' ? lookup.details : undefined;
}

/** The category used for the estimate: the product's, else a guess from the name. */
export function categoryFor(draft: Pick<Draft, 'category' | 'name'>): string | undefined {
  return draft.category || guessCategory(draft.name);
}

/** The estimated date for this draft, if its kind of food has a rule (Req 4.1). */
export function estimateFor(
  draft: Pick<Draft, 'category' | 'name' | 'location'>,
  rules: readonly ShelfLifeRule[],
  today: string,
): IsoDate | undefined {
  return estimateExpiry(rules, categoryFor(draft), draft.location, today);
}

/** The draft with its estimate filled in, or no date when there is none. */
export function withEstimate(draft: Draft, rules: readonly ShelfLifeRule[], today: string): Draft {
  const estimate = estimateFor(draft, rules, today);
  return estimate
    ? { ...draft, expiry_date: estimate, expiry_kind: 'estimated' }
    : { ...draft, expiry_date: '', expiry_kind: 'none' };
}

/**
 * The first draft for a scanned code: the product's name, pack size and usual
 * place, with an estimated date already filled in so the user only fixes it
 * when the pack says otherwise. With a matching active item the mode follows
 * `sameBatch`.
 */
export function initialDraft(
  lookup: LookupResult,
  matches: readonly Item[],
  rules: readonly ShelfLifeRule[],
  today: string,
): Draft {
  const details = detailsOf(lookup);
  const match = matches[0];
  const location =
    details?.location ??
    match?.location ??
    defaultLocationFor(rules, details?.category ?? guessCategory(details?.name ?? '')) ??
    FALLBACK_LOCATION;
  const size = parsePackSize(details?.quantity_text);
  const draft = withEstimate(
    {
      name: details?.name ?? '',
      category: details?.category ?? match?.category ?? '',
      location,
      quantity: String(size ? size.quantity : 1),
      unit: size?.unit ?? match?.unit ?? '',
      expiry_date: '',
      expiry_kind: 'none',
      mode: 'new',
    },
    rules,
    today,
  );
  return { ...draft, mode: match && sameBatch(match, draft) ? 'increment' : 'new' };
}

const printed = (kind: ExpiryKind) => kind === 'use_by' || kind === 'best_before';

/**
 * Whether a new scan belongs with the item already at home, so its quantity
 * is added there rather than kept as its own batch (Req 9.4). Yes when the
 * dates are the same, when neither has a date, or when neither date is from
 * the pack (two estimates only differ by the day they were scanned). Two
 * different pack dates, or a pack date against an estimate, stay separate so
 * each keeps its own reminder.
 */
export function sameBatch(
  match: Pick<Item, 'expiry_date' | 'expiry_kind'>,
  draft: Pick<Draft, 'expiry_date' | 'expiry_kind'>,
): boolean {
  const theirs = match.expiry_kind === 'none' ? '' : (match.expiry_date ?? '');
  const ours = draft.expiry_kind === 'none' ? '' : draft.expiry_date;
  if (theirs === ours) return true;
  return !printed(match.expiry_kind) && !printed(draft.expiry_kind);
}

function round(n: number) {
  return Math.round(n * 1000) / 1000;
}

/**
 * The quantity a matching item has after adding this scan to it: the draft's
 * quantity when the units agree ("415 g" + 415 g), otherwise one more.
 */
export function mergedQuantity(
  match: Pick<Item, 'quantity' | 'unit'>,
  draft: Pick<Draft, 'quantity' | 'unit'>,
): number {
  const typed = Number(draft.quantity.trim());
  const amount = draft.quantity.trim() && Number.isFinite(typed) && typed > 0 ? typed : 1;
  const theirs = (match.unit ?? '').toLowerCase();
  const ours = draft.unit.trim().toLowerCase();
  const step = theirs === ours ? amount : 1;
  return round((match.quantity ?? (theirs === ours ? 0 : 1)) + step);
}

/**
 * The write that adds this scan to the matching item: its quantity, and the
 * earlier of the two dates when they differ, so the reminder comes in time.
 */
export function mergePatch(match: Item, draft: Draft): ItemPatch {
  const patch: ItemPatch = { quantity: mergedQuantity(match, draft) };
  const ours = draft.expiry_kind === 'none' ? '' : draft.expiry_date;
  const theirs = match.expiry_kind === 'none' ? '' : (match.expiry_date ?? '');
  if (ours && (!theirs || ours < theirs)) {
    patch.expiry_date = ours;
    patch.expiry_kind = draft.expiry_kind;
  }
  return patch;
}

/** "5012345678900" → "5 012345 678900", as printed under an EAN-13. */
export function formatBarcode(code: string): string {
  return code.length === 13 ? `${code[0]} ${code.slice(1, 7)} ${code.slice(7)}` : code;
}

/**
 * The name an item scanned offline gets until its barcode is looked up
 * ("Name comes when online"). `useWaitingNames` replaces it.
 */
export function waitingName(code: string): string {
  return `Barcode ${formatBarcode(code)}`;
}

export type DraftProblem = 'name' | 'quantity' | 'date';

/** `nameOptional`: scanned offline, so a blank name waits for the lookup. */
export function validateDraft(draft: Draft, nameOptional = false): DraftProblem | null {
  if (!nameOptional && !draft.name.trim()) return 'name';
  const q = draft.quantity.trim();
  if (q && (!Number.isFinite(Number(q)) || Number(q) < 0)) return 'quantity';
  if (draft.expiry_kind !== 'none' && !draft.expiry_date) return 'date';
  return null;
}

export function toNewItem(code: string, draft: Draft): NewItem {
  const q = draft.quantity.trim();
  const dated = draft.expiry_kind !== 'none' && !!draft.expiry_date;
  const item: NewItem = {
    name: draft.name.trim(),
    location: draft.location,
    product_id: code,
    source: 'barcode',
    expiry_kind: dated ? draft.expiry_kind : 'none',
  };
  if (q) item.quantity = Number(q);
  if (draft.unit.trim()) item.unit = draft.unit.trim();
  if (dated) item.expiry_date = draft.expiry_date;
  const category = categoryFor(draft);
  if (category) item.category = category;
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
  const category = categoryFor(draft);
  if (category) override.category = category;
  if (lookup.status !== 'found') return override;
  const changed =
    name !== initial.name.trim() ||
    draft.category !== initial.category ||
    draft.location !== initial.location;
  return changed ? override : null;
}
