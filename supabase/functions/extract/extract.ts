/**
 * Photo extraction (task 12, Req 2.1, 2.3, 2.4, 2.8, ADR-0003). Pure logic with
 * the model call injected, so it runs under Vitest and the eval script as well
 * as in the Deno edge runtime.
 *
 * Two modes:
 *   - `items`: every product in the photo, with name, category, quantity, printed
 *     expiry date and a suggested location (design §4.1).
 *   - `date`: only the printed date, for "Snap the date" in the barcode flow
 *     (design §4.2 step 5).
 *
 * The model answers in strict JSON (structured outputs). We still validate it
 * with zod and clean it up here, because a schema can't say "a real calendar
 * date" or "one of our categories, else null".
 */
import { z } from 'zod';
import { CATEGORIES, type Category } from './categories.ts';

export const LOCATIONS = ['fridge', 'freezer', 'pantry', 'spice_rack'] as const;
export type Location = (typeof LOCATIONS)[number];

/** What the model may say about a printed date. `estimated` is only ever set by the client. */
export const PRINTED_EXPIRY_KINDS = ['use_by', 'best_before', 'none'] as const;
export type PrintedExpiryKind = (typeof PRINTED_EXPIRY_KINDS)[number];

export const MODES = ['items', 'date'] as const;
export type ExtractMode = (typeof MODES)[number];

/** Claude accepts images up to 5 MB. A 1568 px JPEG from the app is well under 1 MB. */
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
/** More than this in one photo is almost certainly the model listing noise. */
export const MAX_ITEMS = 30;

export type ImageMediaType = 'image/jpeg' | 'image/png' | 'image/webp';

// ---------------------------------------------------------------------------
// Request body
// ---------------------------------------------------------------------------

export interface ExtractInput {
  mode: ExtractMode;
  /** Base64 image data, without any `data:` prefix. */
  image: string;
  mediaType: ImageMediaType;
}

export type ParsedRequest =
  { ok: true; input: ExtractInput } | { ok: false; status: 400 | 413; error: string };

const requestSchema = z.object({
  mode: z.enum(MODES).default('items'),
  image: z.string().min(1),
});

/** The media type from the file's first bytes, so a mislabelled upload can't confuse the API. */
export function sniffMediaType(base64: string): ImageMediaType | null {
  if (base64.startsWith('/9j/')) return 'image/jpeg';
  if (base64.startsWith('iVBORw0KGgo')) return 'image/png';
  // "RIFF", four size bytes, then "WEBP": the first 16 base64 characters are 12 bytes.
  if (base64.startsWith('UklGR')) {
    try {
      if (atob(base64.slice(0, 16)).slice(8, 12) === 'WEBP') return 'image/webp';
    } catch {
      return null;
    }
  }
  return null;
}

export function parseRequest(body: unknown): ParsedRequest {
  const parsed = requestSchema.safeParse(body);
  if (!parsed.success) return { ok: false, status: 400, error: 'Send { mode, image }' };
  const image = parsed.data.image.replace(/^data:[^,]*;base64,/, '').replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(image)) {
    return { ok: false, status: 400, error: 'Image must be base64' };
  }
  if (Math.floor((image.length * 3) / 4) > MAX_IMAGE_BYTES) {
    return { ok: false, status: 413, error: 'Image is larger than 5 MB' };
  }
  const mediaType = sniffMediaType(image);
  if (!mediaType) return { ok: false, status: 400, error: 'Image must be JPEG, PNG or WebP' };
  return { ok: true, input: { mode: parsed.data.mode, image, mediaType } };
}

// ---------------------------------------------------------------------------
// Prompt and output schema
// ---------------------------------------------------------------------------

const DATE_RULES = `Reading printed dates (UK and EU packaging):
- Numeric dates are day first: 03/12/26 and 03.12.2026 are 3 December 2026.
- A month and year only ("BB 03/27", "BEST BEFORE END MAR 2027") means the last day of that month: 2027-03-31.
- A day and month with no year ("USE BY 12 DEC") takes the year that puts the date nearest to today, preferring the future.
- "Use by" and "UB" mean use_by. "Best before", "BB", "BBE" and "best before end" mean best_before.
- Ignore "display until", "sell by", packing dates and production codes; they are not expiry dates.
- Embossed, dot-matrix or inkjet print counts; read it carefully.
- If you cannot read a date with confidence, return null. Never guess a date.
- expiry_text is the date exactly as printed, including any label such as "BB" (null when there is none).`;

const CONFIDENCE_RULES = `Confidence is a number from 0 to 1: 0.9 or more when the text is clearly legible, around 0.5 when partly obscured or inferred from packaging, and below 0.3 when it is a guess.`;

export const ITEMS_SYSTEM_PROMPT = `You read photos of groceries, fridge shelves, freezer drawers, pantry cupboards and spice racks for a household inventory app, and list each distinct food product you can see.

For each product:
- name: a short, plain product name a person would write on a list ("Semi-skimmed milk", "Chopped tomatoes"), without the brand.
- brand: the brand if printed, else null.
- category: one of ${CATEGORIES.join(', ')}; null if none fits.
- quantity and unit: how much there is. Two identical tins are quantity 2 with unit null; one 500 g bag is quantity 500 with unit "g". Use null when unsure.
- suggested_location: fridge, freezer, pantry or spice_rack, from where it was photographed and how the product is normally stored.
- expiry_date (ISO yyyy-mm-dd), expiry_kind (use_by, best_before or none) and expiry_text, from the date printed on that product.

${DATE_RULES}

${CONFIDENCE_RULES}

List identical products once with a quantity. Skip anything that is not food or drink. If there are no products, return an empty list.`;

export const DATE_SYSTEM_PROMPT = `You read the expiry date printed on one food product for a household inventory app. The photo is a close-up of the date area.

${DATE_RULES}

${CONFIDENCE_RULES}

If several dates are printed, choose the use-by or best-before date. If there is no readable expiry date, return expiry_date null and expiry_kind none.`;

const nullableString = { type: ['string', 'null'] } as const;
const nullableNumber = { type: ['number', 'null'] } as const;

const dateFields = {
  expiry_date: { ...nullableString, description: 'ISO date yyyy-mm-dd, or null' },
  expiry_kind: { type: 'string', enum: [...PRINTED_EXPIRY_KINDS] },
  expiry_text: nullableString,
} as const;

/** JSON schema for structured outputs (`output_config.format`), items mode. */
export const ITEMS_OUTPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['items'],
  properties: {
    items: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: [
          'name',
          'brand',
          'category',
          'quantity',
          'unit',
          'expiry_date',
          'expiry_kind',
          'expiry_text',
          'suggested_location',
          'confidence',
        ],
        properties: {
          name: { type: 'string' },
          brand: nullableString,
          category: { anyOf: [{ type: 'string', enum: [...CATEGORIES] }, { type: 'null' }] },
          quantity: nullableNumber,
          unit: nullableString,
          ...dateFields,
          suggested_location: { type: 'string', enum: [...LOCATIONS] },
          confidence: {
            type: 'object',
            additionalProperties: false,
            required: ['name', 'expiry_date'],
            properties: { name: { type: 'number' }, expiry_date: { type: 'number' } },
          },
        },
      },
    },
  },
} as const;

/** JSON schema for structured outputs, date mode. */
export const DATE_OUTPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['expiry_date', 'expiry_kind', 'expiry_text', 'confidence'],
  properties: { ...dateFields, confidence: { type: 'number' } },
} as const;

// ---------------------------------------------------------------------------
// Validating and cleaning the model's answer
// ---------------------------------------------------------------------------

const looseNumber = z.number().nullable().catch(null);
const looseString = z.string().nullable().catch(null);

const rawDateFields = {
  expiry_date: looseString,
  expiry_kind: z.enum(PRINTED_EXPIRY_KINDS).catch('none'),
  expiry_text: looseString,
};

const rawItemSchema = z.object({
  name: z.string(),
  brand: looseString,
  category: looseString,
  quantity: looseNumber,
  unit: looseString,
  ...rawDateFields,
  suggested_location: z.enum(LOCATIONS).catch('pantry'),
  confidence: z
    .object({ name: looseNumber, expiry_date: looseNumber })
    .catch({ name: null, expiry_date: null }),
});

const rawItemsSchema = z.object({ items: z.array(z.unknown()) });
const rawDateSchema = z.object({ ...rawDateFields, confidence: looseNumber });

export interface ExtractedItem {
  name: string;
  brand: string | null;
  category: Category | null;
  quantity: number | null;
  unit: string | null;
  expiry_date: string | null;
  expiry_kind: PrintedExpiryKind;
  expiry_text: string | null;
  suggested_location: Location;
  confidence: { name: number; expiry_date: number };
}

export interface ExtractedDate {
  expiry_date: string | null;
  expiry_kind: PrintedExpiryKind;
  expiry_text: string | null;
  confidence: number;
}

function clean(text: string | null, max = 120): string | null {
  const trimmed = text?.replace(/\s+/g, ' ').trim().slice(0, max);
  return trimmed || null;
}

function clamp01(value: number | null): number {
  if (value === null || !Number.isFinite(value)) return 0;
  // Some answers come back as percentages.
  const scaled = value > 1 && value <= 100 ? value / 100 : value;
  return Math.min(1, Math.max(0, scaled));
}

function isoDayNumber(iso: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match) return null;
  const [, y, m, d] = match.map(Number) as [number, number, number, number];
  const time = Date.UTC(y, m - 1, d);
  const date = new Date(time);
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) {
    return null;
  }
  return time / 86_400_000;
}

/**
 * A real calendar date in a sensible window around today, or null. Long-life
 * tins and spices can carry dates years ahead; anything far outside is a misread.
 */
export function plausibleExpiry(value: string | null, today: string): string | null {
  if (!value) return null;
  const day = isoDayNumber(value.trim());
  const now = isoDayNumber(today);
  if (day === null || now === null) return null;
  if (day < now - 2 * 366 || day > now + 10 * 366) return null;
  return value.trim();
}

/** Keeps the date, kind and confidence consistent with each other. */
function cleanDate(
  raw: { expiry_date: string | null; expiry_kind: PrintedExpiryKind; expiry_text: string | null },
  confidence: number | null,
  today: string,
) {
  const expiry_date = plausibleExpiry(raw.expiry_date, today);
  // A date with no recognisable label is treated as best before: the gentler reading.
  const expiry_kind: PrintedExpiryKind = !expiry_date
    ? 'none'
    : raw.expiry_kind === 'none'
      ? 'best_before'
      : raw.expiry_kind;
  return {
    expiry_date,
    expiry_kind,
    expiry_text: clean(raw.expiry_text, 60),
    confidence: expiry_date ? clamp01(confidence) : 0,
  };
}

const categorySet = new Set<string>(CATEGORIES);

export function normaliseItems(json: unknown, today: string): ExtractedItem[] | null {
  const parsed = rawItemsSchema.safeParse(json);
  if (!parsed.success) return null;
  const items: ExtractedItem[] = [];
  for (const entry of parsed.data.items) {
    const item = rawItemSchema.safeParse(entry);
    if (!item.success) continue;
    const raw = item.data;
    const name = clean(raw.name, 80);
    if (!name) continue;
    const date = cleanDate(raw, raw.confidence.expiry_date, today);
    const quantity =
      raw.quantity !== null && Number.isFinite(raw.quantity) && raw.quantity > 0
        ? raw.quantity
        : null;
    items.push({
      name,
      brand: clean(raw.brand, 60),
      category: raw.category && categorySet.has(raw.category) ? (raw.category as Category) : null,
      quantity,
      unit: quantity === null ? null : clean(raw.unit, 12),
      expiry_date: date.expiry_date,
      expiry_kind: date.expiry_kind,
      expiry_text: date.expiry_text,
      suggested_location: raw.suggested_location,
      confidence: { name: clamp01(raw.confidence.name), expiry_date: date.confidence },
    });
    if (items.length === MAX_ITEMS) break;
  }
  return items;
}

export function normaliseDate(json: unknown, today: string): ExtractedDate | null {
  const parsed = rawDateSchema.safeParse(json);
  if (!parsed.success) return null;
  return cleanDate(parsed.data, parsed.data.confidence, today);
}

// ---------------------------------------------------------------------------
// Running an extraction
// ---------------------------------------------------------------------------

/** One model call, independent of the SDK so the logic can be tested with a fake. */
export interface ModelRequest {
  system: string;
  schema: Record<string, unknown>;
  image: string;
  mediaType: ImageMediaType;
  text: string;
}

export interface ModelReply {
  /** `end_turn`, `max_tokens`, `refusal`, ... */
  stopReason: string | null;
  /** The JSON text of the answer. */
  text: string;
  /** The model that answered, which differs from the configured one after a fallback. */
  model: string;
}

/** Thrown by a model caller when the time budget runs out. */
export class ExtractTimeoutError extends Error {
  constructor() {
    super('Extraction timed out');
    this.name = 'ExtractTimeoutError';
  }
}

export type ExtractResult =
  | { status: 'ok'; mode: 'items'; items: ExtractedItem[]; model: string }
  | { status: 'ok'; mode: 'date'; date: ExtractedDate; model: string }
  /** The model declined or answered with something we can't use. */
  | { status: 'unreadable' }
  | { status: 'timeout' }
  | { status: 'unavailable' };

export function buildModelRequest(input: ExtractInput, today: string): ModelRequest {
  const items = input.mode === 'items';
  return {
    system: items ? ITEMS_SYSTEM_PROMPT : DATE_SYSTEM_PROMPT,
    schema: items ? ITEMS_OUTPUT_SCHEMA : DATE_OUTPUT_SCHEMA,
    image: input.image,
    mediaType: input.mediaType,
    // Today's date goes in the user turn, so the system prompt stays identical across calls.
    text: `Today is ${today}. ${items ? 'List the products in this photo.' : 'Read the expiry date in this photo.'}`,
  };
}

export async function runExtraction(
  callModel: (request: ModelRequest) => Promise<ModelReply>,
  input: ExtractInput,
  today: string,
): Promise<ExtractResult> {
  let reply: ModelReply;
  try {
    reply = await callModel(buildModelRequest(input, today));
  } catch (e) {
    if (e instanceof ExtractTimeoutError) return { status: 'timeout' };
    console.error('extract model call failed', e);
    return { status: 'unavailable' };
  }
  if (reply.stopReason !== 'end_turn') {
    console.warn('extract stopped early', reply.stopReason);
    return { status: 'unreadable' };
  }
  let json: unknown;
  try {
    json = JSON.parse(reply.text);
  } catch {
    return { status: 'unreadable' };
  }
  if (input.mode === 'items') {
    const items = normaliseItems(json, today);
    return items
      ? { status: 'ok', mode: 'items', items, model: reply.model }
      : { status: 'unreadable' };
  }
  const date = normaliseDate(json, today);
  return date ? { status: 'ok', mode: 'date', date, model: reply.model } : { status: 'unreadable' };
}
