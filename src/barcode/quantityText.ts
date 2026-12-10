import { normaliseQuantity } from '../domain/units';

/**
 * Pack sizes as Open Food Facts writes them ("415 g", "1,5 L", "6 x 330 ml")
 * turned into a quantity and unit for the item form (Req 9.1). Anything we
 * can't read confidently returns `undefined` and the fields stay empty.
 */
export interface PackSize {
  quantity: number;
  unit: string;
}

/** Pack units we read; they become units from the fixed list (33 cl → 330 ml). */
const PACK_UNITS = new Set(['g', 'gr', 'kg', 'mg', 'ml', 'cl', 'dl', 'l', 'oz', 'lb']);

const NUMBER = String.raw`(\d+(?:[.,]\d+)?)`;
const PACK = new RegExp(String.raw`^(?:(\d+)\s*[x×*]\s*)?${NUMBER}\s*([a-z]+)\.?$`, 'i');

export function parsePackSize(text: string | undefined | null): PackSize | undefined {
  if (!text) return undefined;
  // "400 g (drained 240 g)": the first size is the one on the front of the pack.
  const head = text.split(/[(/;]/)[0]!.trim();
  const match = PACK.exec(head);
  if (!match) return undefined;
  const [, packs, amount, rawUnit] = match;
  const value = Number(amount!.replace(',', '.'));
  if (!PACK_UNITS.has(rawUnit!.toLowerCase()) || !Number.isFinite(value) || value <= 0) {
    return undefined;
  }
  const total = value * (packs ? Number(packs) : 1);
  const size = normaliseQuantity(total, rawUnit);
  // Avoid 0.30000000000000004 from multiplying decimals.
  return { quantity: Math.round(size.quantity * 1000) / 1000, unit: size.unit! };
}
