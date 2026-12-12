import type { ExpiryKind, IsoDate } from '../domain';

const SHORT_MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

/** The photo review's date row label (PhotoReview, PhotoEstimated boards). */
export function dateRowLabel(kind: ExpiryKind): string {
  return kind === 'use_by' ? 'Use by' : kind === 'estimated' ? 'Good until' : 'Best before';
}

/** "22 Dec 2026", or "~13 Dec 2026" for an estimate: the photo review always shows the year. */
export function fullDate(date: IsoDate, estimated = false): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return `${estimated ? '~' : ''}${d} ${SHORT_MONTHS[m - 1]} ${y}`;
}

/** "ground_spices" → "Ground spices". */
export function categoryLabel(category: string): string {
  const text = category.replace(/_/g, ' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** "this milk", "these tomatoes": the last word of the name, for the sheet's title. */
export function thisNoun(name: string): string {
  const word = name.replace(/×\d+/g, '').trim().split(/\s+/).at(-1)?.toLowerCase() ?? '';
  if (!word) return 'this';
  const plural = word.length > 3 && word.endsWith('s') && !word.endsWith('ss');
  return `${plural ? 'these' : 'this'} ${word}`;
}
