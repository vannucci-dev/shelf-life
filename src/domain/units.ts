/**
 * The fixed list of units an item can have. Items used to take free text, so
 * older items (and pack sizes from Open Food Facts) can say "Gr", "lt" or
 * "33 cl": `normaliseQuantity` turns those into a unit from the list,
 * converting the amount where needed, and leaves anything it can't read as it is.
 */

export const UNITS = [
  'g',
  'kg',
  'ml',
  'L',
  'pieces',
  'pack',
  'tin',
  'jar',
  'bottle',
  'bag',
  'bunch',
  'portions',
] as const;

export type Unit = (typeof UNITS)[number];

/** Units that weigh or measure, where a few grams at a time make sense. */
export const MEASURE_UNITS: ReadonlySet<string> = new Set<Unit>(['g', 'kg', 'ml', 'L']);

const UNIT_SET: ReadonlySet<string> = new Set(UNITS);

export function isUnit(text: string | null | undefined): text is Unit {
  return !!text && UNIT_SET.has(text);
}

/** Spellings people and packs use, lower-cased, and the unit and factor they mean. */
const ALIASES: Record<string, { unit: Unit; factor?: number }> = {
  g: { unit: 'g' },
  gr: { unit: 'g' },
  grs: { unit: 'g' },
  gm: { unit: 'g' },
  gms: { unit: 'g' },
  gram: { unit: 'g' },
  grams: { unit: 'g' },
  gramme: { unit: 'g' },
  grammes: { unit: 'g' },
  mg: { unit: 'g', factor: 0.001 },
  kg: { unit: 'kg' },
  kgs: { unit: 'kg' },
  kilo: { unit: 'kg' },
  kilos: { unit: 'kg' },
  kilogram: { unit: 'kg' },
  kilograms: { unit: 'kg' },
  oz: { unit: 'g', factor: 28.35 },
  lb: { unit: 'g', factor: 453.6 },
  lbs: { unit: 'g', factor: 453.6 },
  ml: { unit: 'ml' },
  mls: { unit: 'ml' },
  millilitre: { unit: 'ml' },
  millilitres: { unit: 'ml' },
  milliliter: { unit: 'ml' },
  milliliters: { unit: 'ml' },
  cl: { unit: 'ml', factor: 10 },
  dl: { unit: 'ml', factor: 100 },
  l: { unit: 'L' },
  lt: { unit: 'L' },
  ltr: { unit: 'L' },
  ltrs: { unit: 'L' },
  litre: { unit: 'L' },
  litres: { unit: 'L' },
  liter: { unit: 'L' },
  liters: { unit: 'L' },
  pc: { unit: 'pieces' },
  pcs: { unit: 'pieces' },
  piece: { unit: 'pieces' },
  pieces: { unit: 'pieces' },
  x: { unit: 'pieces' },
  each: { unit: 'pieces' },
  item: { unit: 'pieces' },
  items: { unit: 'pieces' },
  unit: { unit: 'pieces' },
  units: { unit: 'pieces' },
  pack: { unit: 'pack' },
  packs: { unit: 'pack' },
  packet: { unit: 'pack' },
  packets: { unit: 'pack' },
  pk: { unit: 'pack' },
  box: { unit: 'pack' },
  boxes: { unit: 'pack' },
  tin: { unit: 'tin' },
  tins: { unit: 'tin' },
  can: { unit: 'tin' },
  cans: { unit: 'tin' },
  jar: { unit: 'jar' },
  jars: { unit: 'jar' },
  bottle: { unit: 'bottle' },
  bottles: { unit: 'bottle' },
  bag: { unit: 'bag' },
  bags: { unit: 'bag' },
  bunch: { unit: 'bunch' },
  bunches: { unit: 'bunch' },
  portion: { unit: 'portions' },
  portions: { unit: 'portions' },
  serving: { unit: 'portions' },
  servings: { unit: 'portions' },
};

function round(n: number): number {
  return Math.round(n * 1000) / 1000;
}

/**
 * A quantity and unit from the list: "75 Gr" → 75 g, "33 cl" → 330 ml.
 * A unit we can't read stays as it was, so nothing is lost.
 */
export function normaliseQuantity<Q extends number | null | undefined>(
  quantity: Q,
  unit: string | null | undefined,
): { quantity: Q; unit: string | null } {
  const text = unit?.trim() ?? '';
  if (!text) return { quantity, unit: null };
  const alias = ALIASES[text.toLowerCase().replace(/\.$/, '')];
  if (!alias) return { quantity, unit: text };
  const converted =
    alias.factor && typeof quantity === 'number' ? round(quantity * alias.factor) : quantity;
  return { quantity: converted as Q, unit: alias.unit };
}

/** The picker's choices: "No unit", the list, and an older item's own unit if it isn't on it. */
export function unitOptions(current?: string | null): { id: string; label: string }[] {
  const options = [{ id: '', label: 'No unit' }, ...UNITS.map((u) => ({ id: u, label: u }))];
  if (current && !isUnit(current)) options.push({ id: current, label: current });
  return options;
}

/**
 * How much one tap of − or + changes: 1 for things you count, and for weights
 * and volumes a round tenth of what's there (450 g → 50 g, 1 L → 0.1 L), so
 * using part of a pack takes a few taps rather than hundreds.
 */
export function quantityStep(quantity: number | null | undefined, unit: string | null | undefined) {
  // In the item's own unit, which an older item may have spelled "cl" or "Gr".
  const measure = normaliseQuantity(quantity ?? 0, unit).unit;
  if (!measure || !MEASURE_UNITS.has(measure)) return 1;
  const raw = (quantity ?? 0) / 10;
  if (!(raw > 0)) return measure === 'g' || measure === 'ml' ? 10 : 0.1;
  const power = 10 ** Math.floor(Math.log10(raw));
  const nice = [1, 2, 5, 10].find((n) => n * power >= raw) ?? 10;
  return round(nice * power);
}

/** Shortcuts for "I used": quarters of a weighed pack, or 1 and 2 of things you count. */
export function usedShortcuts(
  quantity: number | null | undefined,
  unit: string | null | undefined,
): { label: string; amount: number }[] {
  if (!quantity || quantity <= 0) return [];
  const normal = normaliseQuantity(quantity, unit);
  const shown = (n: number) => (normal.unit ? `${n} ${normal.unit}` : String(n));
  if (normal.unit && MEASURE_UNITS.has(normal.unit)) {
    const whole = normal.unit === 'g' || normal.unit === 'ml';
    const part = (f: number) =>
      whole ? Math.round(normal.quantity * f) : round(normal.quantity * f);
    return [
      { label: `¼ · ${shown(part(0.25))}`, amount: part(0.25) },
      { label: `½ · ${shown(part(0.5))}`, amount: part(0.5) },
      { label: `¾ · ${shown(part(0.75))}`, amount: part(0.75) },
      { label: 'All', amount: normal.quantity },
    ];
  }
  const counts = [1, 2]
    .filter((n) => n < normal.quantity)
    .map((n) => ({ label: String(n), amount: n }));
  return [...counts, { label: 'All', amount: normal.quantity }];
}
