import type { NewItem } from '../db';
import {
  defaultLocationFor,
  guessCategory,
  estimateExpiry,
  normaliseQuantity,
  type ExpiryKind,
  type Location,
  type ShelfLifeRule,
} from '../domain';
import type { ExtractedDate, ExtractedItem } from './remote';

/**
 * Editable drafts for items read from a photo (Req 2.2–2.7, design §4.1), and
 * how they become repository writes. Kept free of React so the rules are easy
 * to test.
 */

/** Fields the model read with less confidence than this are flagged for review (Req 2.3). */
export const LOW_CONFIDENCE = 0.7;

export type DatedKind = Exclude<ExpiryKind, 'none'>;

export interface PhotoDraft {
  key: string;
  name: string;
  category: string;
  location: Location;
  /** Form text, so a half-typed number survives. */
  quantity: string;
  unit: string;
  expiry_date: string;
  expiry_kind: DatedKind;
  /**
   * The date follows the shelf-life estimate (Req 2.4): nothing was printed and
   * the user hasn't typed one, so changing the type or location re-estimates it.
   */
  auto_estimate: boolean;
  /** What the model printed for the date, shown as a hint. */
  expiry_text: string | null;
  brand: string | null;
  /** Fields to highlight for review. Cleared once the user edits that field. */
  flagged: { name: boolean; expiry_date: boolean };
  /** The model's confidence, stored on the item. Absent for a manual draft. */
  confidence?: { name: number; expiry_date: number };
}

let counter = 0;
const nextKey = () => `draft-${++counter}`;

function round(n: number) {
  return Math.round(n * 1000) / 1000;
}

function withEstimate(
  draft: PhotoDraft,
  rules: readonly ShelfLifeRule[],
  today: string,
): PhotoDraft {
  if (!draft.auto_estimate) return draft;
  const estimate = estimateExpiry(rules, draft.category || undefined, draft.location, today);
  return estimate
    ? { ...draft, expiry_date: estimate, expiry_kind: 'estimated' }
    : { ...draft, expiry_date: '', expiry_kind: 'best_before' };
}

/** One draft per product the model found, with an estimate where no date was printed. */
export function draftFromExtracted(
  item: ExtractedItem,
  rules: readonly ShelfLifeRule[],
  today: string,
): PhotoDraft {
  const known = item.category && rules.some((r) => r.category === item.category);
  // No usable type from the model: guess one from the name, so a date can still be estimated.
  const category = known ? item.category! : (guessCategory(item.name) ?? '');
  const printed = item.expiry_date && item.expiry_kind !== 'none';
  const size = normaliseQuantity(item.quantity, item.unit);
  const draft: PhotoDraft = {
    key: nextKey(),
    name: item.name,
    brand: item.brand,
    category,
    location: item.suggested_location,
    quantity: size.quantity === null ? '' : String(round(size.quantity)),
    unit: size.unit ?? '',
    expiry_date: printed ? item.expiry_date! : '',
    expiry_kind: printed ? (item.expiry_kind as DatedKind) : 'best_before',
    auto_estimate: !printed,
    expiry_text: item.expiry_text,
    flagged: {
      name: item.confidence.name < LOW_CONFIDENCE,
      expiry_date: !!printed && item.confidence.expiry_date < LOW_CONFIDENCE,
    },
    confidence: item.confidence,
  };
  return withEstimate(draft, rules, today);
}

/** An empty draft for typing an item in by hand, e.g. after a failed read (Req 2.5). */
export function manualDraft(location: Location = 'fridge'): PhotoDraft {
  return {
    key: nextKey(),
    name: '',
    brand: null,
    category: '',
    location,
    quantity: '',
    unit: '',
    expiry_date: '',
    expiry_kind: 'best_before',
    auto_estimate: true,
    expiry_text: null,
    flagged: { name: false, expiry_date: false },
  };
}

export type DraftPatch = Partial<
  Pick<
    PhotoDraft,
    'name' | 'category' | 'location' | 'quantity' | 'unit' | 'expiry_date' | 'expiry_kind'
  >
>;

/**
 * Applies a user edit. Editing a flagged field clears its flag; changing the
 * type or location re-estimates a date that was itself an estimate (Req 2.6).
 */
export function editDraft(
  draft: PhotoDraft,
  patch: DraftPatch,
  rules: readonly ShelfLifeRule[],
  today: string,
): PhotoDraft {
  let next: PhotoDraft = { ...draft, ...patch, flagged: { ...draft.flagged } };
  if ('name' in patch) next.flagged.name = false;
  if ('expiry_date' in patch || 'expiry_kind' in patch) {
    next.flagged.expiry_date = false;
    next.auto_estimate = false;
  }
  if ('category' in patch && patch.category && !('location' in patch) && !draft.category) {
    // Picking a type for an item with none moves it to where that type usually lives.
    next.location = defaultLocationFor(rules, patch.category) ?? next.location;
  }
  if (('category' in patch || 'location' in patch) && draft.auto_estimate) {
    next = withEstimate(next, rules, today);
  }
  return next;
}

/** Applies a date read by "Photo of date" (design §4.2 step 5). */
export function applyReadDate(date: ExtractedDate) {
  if (!date.expiry_date || date.expiry_kind === 'none') return null;
  return {
    expiry_date: date.expiry_date,
    expiry_kind: date.expiry_kind as DatedKind,
    low: date.confidence < LOW_CONFIDENCE,
  };
}

export type DraftProblem = 'name' | 'quantity';

export function validateDraft(draft: PhotoDraft): DraftProblem | null {
  if (!draft.name.trim()) return 'name';
  const q = draft.quantity.trim();
  if (q && (!Number.isFinite(Number(q)) || Number(q) < 0)) return 'quantity';
  return null;
}

export function toNewItem(draft: PhotoDraft, thumbnailPath?: string): NewItem {
  const q = draft.quantity.trim();
  const item: NewItem = {
    name: draft.name.trim(),
    location: draft.location,
    source: 'photo',
    expiry_kind: draft.expiry_date ? draft.expiry_kind : 'none',
  };
  if (q) item.quantity = Number(q);
  if (draft.unit.trim()) item.unit = draft.unit.trim();
  if (draft.expiry_date) item.expiry_date = draft.expiry_date;
  if (draft.category) item.category = draft.category;
  if (draft.confidence) item.extraction_confidence = { ...draft.confidence };
  if (thumbnailPath) item.thumbnail_path = thumbnailPath;
  return item;
}
