/**
 * Scoring for the photo extraction eval (task 12). Pure, so it is unit-tested.
 *
 * Names are compared loosely (the model may say "Semi-skimmed milk" where the
 * expected file says "Milk, semi skimmed"); dates must match exactly, because a
 * date that is a day out is wrong.
 */

export interface ExpectedItem {
  name: string;
  /** ISO date, or null when no date is readable in the photo. */
  expiry_date: string | null;
}

export type Expected =
  | { mode: 'items'; today?: string; items: ExpectedItem[] }
  | { mode: 'date'; today?: string; expiry_date: string | null };

export interface PhotoScore {
  /** Expected items found, by name. */
  namesFound: number;
  namesExpected: number;
  /** Items the model listed. */
  namesPredicted: number;
  /** Dates read correctly, among expected items that were found (or the one date, in date mode). */
  datesCorrect: number;
  datesChecked: number;
  misses: string[];
}

const STOP_WORDS = new Set(['a', 'an', 'and', 'of', 'the', 'in', 'with']);

export function nameTokens(name: string): Set<string> {
  return new Set(
    name
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .split(/[^a-z0-9]+/)
      .filter((t) => t && !STOP_WORDS.has(t))
      // Crude singular, so "tomatoes" matches "tomato" and "eggs" matches "egg".
      .map((t) => t.replace(/(oes|es|s)$/, (m) => (m === 'oes' ? 'o' : m === 'es' ? 'e' : ''))),
  );
}

/** 1 when one name's words all appear in the other, otherwise the share of words in common. */
export function nameSimilarity(a: string, b: string): number {
  const ta = nameTokens(a);
  const tb = nameTokens(b);
  if (!ta.size || !tb.size) return 0;
  let common = 0;
  for (const t of ta) if (tb.has(t)) common++;
  if (common === Math.min(ta.size, tb.size)) return 1;
  return common / new Set([...ta, ...tb]).size;
}

export const NAME_MATCH_THRESHOLD = 0.5;

export function scoreItems(
  expected: ExpectedItem[],
  predicted: { name: string; expiry_date: string | null }[],
): PhotoScore {
  // Greedy matching, best pairs first, each item used once.
  const pairs: [number, number, number][] = [];
  expected.forEach((e, i) =>
    predicted.forEach((p, j) => {
      const sim = nameSimilarity(e.name, p.name);
      if (sim >= NAME_MATCH_THRESHOLD) pairs.push([sim, i, j]);
    }),
  );
  pairs.sort((x, y) => y[0] - x[0]);
  const usedE = new Map<number, number>();
  const usedP = new Set<number>();
  for (const [, i, j] of pairs) {
    if (usedE.has(i) || usedP.has(j)) continue;
    usedE.set(i, j);
    usedP.add(j);
  }

  let datesCorrect = 0;
  const misses: string[] = [];
  expected.forEach((e, i) => {
    const j = usedE.get(i);
    if (j === undefined) {
      misses.push(`missing "${e.name}"`);
      return;
    }
    const got = predicted[j]!.expiry_date;
    if (got === e.expiry_date) datesCorrect++;
    else misses.push(`"${e.name}": date ${got ?? 'none'}, expected ${e.expiry_date ?? 'none'}`);
  });
  predicted.forEach((p, j) => {
    if (!usedP.has(j)) misses.push(`extra "${p.name}"`);
  });

  return {
    namesFound: usedE.size,
    namesExpected: expected.length,
    namesPredicted: predicted.length,
    datesCorrect,
    datesChecked: usedE.size,
    misses,
  };
}

export function scoreDate(expected: string | null, predicted: string | null): PhotoScore {
  const correct = expected === predicted;
  return {
    namesFound: 0,
    namesExpected: 0,
    namesPredicted: 0,
    datesCorrect: correct ? 1 : 0,
    datesChecked: 1,
    misses: correct ? [] : [`date ${predicted ?? 'none'}, expected ${expected ?? 'none'}`],
  };
}

export interface Totals {
  photos: number;
  failed: number;
  nameRecall: number;
  namePrecision: number;
  dateAccuracy: number;
}

const ratio = (a: number, b: number) => (b === 0 ? 1 : a / b);

/** A photo that failed to extract counts as everything missed. */
export function totals(scores: (PhotoScore | null)[], expected: Expected[]): Totals {
  let found = 0;
  let exp = 0;
  let pred = 0;
  let datesCorrect = 0;
  let datesTotal = 0;
  scores.forEach((s, i) => {
    const e = expected[i]!;
    const expectedNames = e.mode === 'items' ? e.items.length : 0;
    const expectedDates = e.mode === 'items' ? e.items.length : 1;
    exp += expectedNames;
    datesTotal += expectedDates;
    if (!s) return;
    found += s.namesFound;
    pred += s.namesPredicted;
    datesCorrect += s.datesCorrect;
  });
  return {
    photos: scores.length,
    failed: scores.filter((s) => s === null).length,
    nameRecall: ratio(found, exp),
    namePrecision: ratio(found, pred),
    // Over every expected date, so a missed item counts as a missed date too.
    dateAccuracy: ratio(datesCorrect, datesTotal),
  };
}
