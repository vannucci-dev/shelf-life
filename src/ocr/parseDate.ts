import { addDays, daysBetween, type IsoDate } from '../domain';

/**
 * Finding the expiry date in text read off a pack on the phone (no Claude call).
 *
 * The text comes from on-device OCR, so it is noisy: dot-matrix and inkjet
 * prints come out with O for 0, I or l for 1, S for 5 and so on, words split
 * across lines, and stray punctuation. The rules follow the ones Claude is given
 * in `supabase/functions/extract/extract.ts` (DATE_RULES), so both readers agree:
 *
 * - "USE BY", "UB" mean use_by; "BEST BEFORE (END)", "BB", "BBE", "BEST BY",
 *   "EXP"/"EXPIRY" mean best_before (a date with no label is best before too).
 * - "DISPLAY UNTIL", "SELL BY", packing and production dates are ignored.
 * - Month and year only ("BB 03/27", "MAR 2027") is the last day of that month.
 * - Day and month with no year takes the year nearest today, preferring the future.
 * - Numbers are read day first (UK): 04/05/27 is 4 May 2027.
 */

export type ReadKind = 'use_by' | 'best_before';

export interface FoundDate {
  expiry_date: IsoDate;
  expiry_kind: ReadKind;
  /** What was read, tidied up, e.g. "BEST BEFORE 14 MAR 2027". */
  expiry_text: string;
  /** 0 to 1. Below `LOW_CONFIDENCE` (0.7) the app asks Claude instead. */
  confidence: number;
}

const MONTHS: Record<string, number> = {
  JAN: 1, JANUARY: 1,
  FEB: 2, FEBRUARY: 2,
  MAR: 3, MARCH: 3,
  APR: 4, APRIL: 4,
  MAY: 5,
  JUN: 6, JUNE: 6,
  JUL: 7, JULY: 7,
  AUG: 8, AUGUST: 8,
  SEP: 9, SEPT: 9, SEPTEMBER: 9,
  OCT: 10, OCTOBER: 10,
  NOV: 11, NOVEMBER: 11,
  DEC: 12, DECEMBER: 12,
}; // prettier-ignore

const MONTH = Object.keys(MONTHS)
  .sort((a, b) => b.length - a.length)
  .join('|');

interface Keyword {
  re: RegExp;
  kind: ReadKind | 'ignore';
}

// Longest first, so "BEST BEFORE END" wins over "BB" style matches nearby.
const KEYWORDS: Keyword[] = [
  { re: /\bUSE\s*-?\s*BY\b|\bUSE\s*BEFORE\b|\bU\.?\s?B\b\.?/g, kind: 'use_by' },
  {
    re: /\bBEST\s*-?\s*BEFORE(?:\s*END)?\b|\bBEST\s*BY\b|\bB\.?\s?B\.?\s?E\b\.?|\bB\s?\/\s?B\b|\bBB\b|\bEXP(?:IRY|IRES|IRATION)?(?:\s*DATE)?\b\.?/g,
    kind: 'best_before',
  },
  {
    re: /\bDISPLAY\s*UNTIL\b|\bSELL\s*BY\b|\bPACKED(?:\s*ON)?\b|\bPKD\b|\bPRODUCED\b|\bPROD\b\.?|\bMF[DG]\b\.?|\bMANUFACTURED\b|\bDOM\b|\bLOT\b/g,
    kind: 'ignore',
  },
];

// Characters OCR mistakes for digits, inside tokens that are otherwise numbers.
const DIGIT_LOOKALIKES: Record<string, string> = {
  O: '0', Q: '0', D: '0', I: '1', L: '1', '|': '1', '!': '1', Z: '2', S: '5', B: '8', G: '6',
}; // prettier-ignore
// And the other way round, inside tokens that are otherwise month names.
const LETTER_LOOKALIKES: Record<string, string> = { '0': 'O', '1': 'I', '5': 'S', '8': 'B' };

interface Token {
  text: string;
  /** True when lookalike characters were swapped. */
  fixed: boolean;
}

function fixToken(raw: string): Token {
  // Mostly digits with a few lookalikes: "1O/O3/27", "I4", "2O27".
  if (/\d/.test(raw) && /^[0-9OQDILZSBG|!./\-:,]+$/.test(raw)) {
    const text = raw.replace(/[OQDILZSBG|!]/g, (c) => DIGIT_LOOKALIKES[c] ?? c);
    return { text, fixed: text !== raw };
  }
  // A month name with a digit in it: "0CT", "5EP", "N0V".
  const bare = raw.replace(/[.,]$/, '');
  if (/\d/.test(bare) && /^[A-Z0-9]{3,9}$/.test(bare) && /[A-Z]/.test(bare)) {
    const letters = bare.replace(/[0158]/g, (c) => LETTER_LOOKALIKES[c] ?? c);
    if (letters in MONTHS) return { text: raw.replace(bare, letters), fixed: true };
  }
  return { text: raw, fixed: false };
}

interface Prepared {
  text: string;
  /** For each character of `text`, whether it came from a fixed token. */
  fixedAt: boolean[];
}

function prepare(raw: string): Prepared {
  const upper = raw
    .toUpperCase()
    .replace(/[‘’`´]/g, "'")
    .replace(/[–—]/g, '-')
    .replace(/[ \t]+/g, ' ')
    // "BB03/27", "EXP12.03.27": split a label stuck to its date, so the B or P
    // isn't read as a digit.
    .replace(/\b(BBE|BB|UB|EXP)(?=[0-9OI])/g, '$1 ');
  let text = '';
  const fixedAt: boolean[] = [];
  for (const part of upper.split(/(\s+)/)) {
    const token = /^\s+$/.test(part) || !part ? { text: part, fixed: false } : fixToken(part);
    text += token.text;
    for (let i = 0; i < token.text.length; i++) fixedAt.push(token.fixed);
  }
  return { text, fixedAt };
}

interface Candidate {
  start: number;
  end: number;
  date: IsoDate;
  /** How sure the shape alone makes us, before labels. */
  base: number;
}

function iso(y: number, m: number, d: number): IsoDate | null {
  if (m < 1 || m > 12 || d < 1) return null;
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) {
    return null;
  }
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function lastDay(y: number, m: number): IsoDate | null {
  if (m < 1 || m > 12) return null;
  return iso(y, m, new Date(Date.UTC(y, m, 0)).getUTCDate());
}

function fullYear(text: string): number {
  const n = Number(text);
  return text.length === 2 ? 2000 + n : n;
}

/** The year that puts day/month nearest to today, preferring the future. */
function nearestYear(m: number, d: number, today: IsoDate): IsoDate | null {
  const year = Number(today.slice(0, 4));
  let best: { date: IsoDate; score: number } | null = null;
  for (const y of [year - 1, year, year + 1]) {
    const date = iso(y, m, d);
    if (!date) continue;
    const diff = daysBetween(today, date);
    // A date already past counts as three times further away.
    const score = diff >= 0 ? diff : -diff * 3;
    if (!best || score < best.score) best = { date, score };
  }
  return best?.date ?? null;
}

function monthNumber(text: string): number {
  return MONTHS[text] ?? 0;
}

const SEP = String.raw`\s?[./\-]\s?`;

/** Every date-shaped run of text, longest shapes first, without overlaps. */
function candidates(text: string, today: IsoDate): Candidate[] {
  const found: Candidate[] = [];
  const taken: Array<[number, number]> = [];
  const free = (s: number, e: number) => taken.every(([ts, te]) => e <= ts || s >= te);

  function scan(re: RegExp, read: (m: RegExpExecArray) => Omit<Candidate, 'start' | 'end'> | null) {
    for (const m of text.matchAll(re)) {
      const start = m.index;
      const end = start + m[0].length;
      if (!free(start, end)) continue;
      const c = read(m);
      if (!c) continue;
      found.push({ ...c, start, end });
      taken.push([start, end]);
    }
  }

  // 2027-03-14
  scan(new RegExp(String.raw`\b(20\d\d)${SEP}(\d{1,2})${SEP}(\d{1,2})\b`, 'g'), (m) => {
    const date = iso(Number(m[1]), Number(m[2]), Number(m[3]));
    return date ? { date, base: 0.75 } : null;
  });
  // 14/03/27, 14.03.2027, 14-03-27
  scan(new RegExp(String.raw`\b(\d{1,2})${SEP}(\d{1,2})${SEP}(\d{4}|\d{2})\b`, 'g'), (m) => {
    const date = iso(fullYear(m[3]!), Number(m[2]), Number(m[1]));
    return date ? { date, base: 0.75 } : null;
  });
  // 14 MAR 2027, 14MAR27, 14TH MARCH 27, 14 MAR (no year)
  scan(
    new RegExp(
      String.raw`\b(\d{1,2})(?:ST|ND|RD|TH)?[\s./\-]*(${MONTH})\b\.?(?:[\s./\-,]*(\d{4}|\d{2})\b)?`,
      'g',
    ),
    (m) => {
      const month = monthNumber(m[2]!);
      const day = Number(m[1]);
      if (m[3]) {
        const date = iso(fullYear(m[3]), month, day);
        return date ? { date, base: 0.8 } : null;
      }
      const date = nearestYear(month, day, today);
      return date ? { date, base: 0.6 } : null;
    },
  );
  // Same without spaces, as dot-matrix prints often run together: 14MAR27
  scan(new RegExp(String.raw`(\d{1,2})(${MONTH})(\d{4}|\d{2})\b`, 'g'), (m) => {
    const date = iso(fullYear(m[3]!), monthNumber(m[2]!), Number(m[1]));
    return date ? { date, base: 0.75 } : null;
  });
  // MAR 2027, MARCH 27 (month and year: the last day of the month)
  scan(new RegExp(String.raw`\b(${MONTH})\b\.?[\s./\-,]*(\d{4}|\d{2})\b`, 'g'), (m) => {
    const date = lastDay(fullYear(m[2]!), monthNumber(m[1]!));
    return date ? { date, base: 0.75 } : null;
  });
  // 03/2027, 03/27 (month/year) or 14/03 (day/month, no year)
  scan(new RegExp(String.raw`\b(\d{1,2})${SEP}(\d{4}|\d{2})\b`, 'g'), (m) => {
    const first = Number(m[1]);
    const second = m[2]!;
    if (second.length === 4 || Number(second) > 12) {
      const date = lastDay(fullYear(second), first);
      return date ? { date, base: 0.6 } : null;
    }
    const date = nearestYear(Number(second), first, today);
    return date ? { date, base: 0.55 } : null;
  });
  // 14 03 27: dot-matrix often prints spaces instead of separators.
  scan(/\b(\d{2}) (\d{2}) (\d{2})\b/g, (m) => {
    const date = iso(fullYear(m[3]!), Number(m[2]), Number(m[1]));
    return date ? { date, base: 0.6 } : null;
  });

  // Anything outside a sensible window is a misread (as in plausibleExpiry on the server).
  return found.filter((c) => {
    const days = daysBetween(today, c.date);
    return days >= -2 * 366 && days <= 10 * 366;
  });
}

interface Label {
  start: number;
  end: number;
  kind: ReadKind | 'ignore';
}

function labels(text: string): Label[] {
  const out: Label[] = [];
  for (const { re, kind } of KEYWORDS) {
    for (const m of text.matchAll(re)) {
      const start = m.index;
      const end = start + m[0].length;
      if (out.some((l) => start < l.end && end > l.start)) continue;
      out.push({ start, end, kind });
    }
  }
  return out.sort((a, b) => a.start - b.start);
}

/** How far a label may sit from its date: same line, or the line above. */
const LABEL_REACH = 30;

/** The label that belongs to a date: the nearest one before it, else one right after it. */
function labelFor(c: Candidate, all: Label[], text: string): Label | null {
  let before: Label | null = null;
  for (const l of all) {
    if (l.end <= c.start && c.start - l.end <= LABEL_REACH) before = l;
  }
  // Another date between the label and this one means the label is that date's.
  if (before && /\d{1,2}\s?[./-]\s?\d{1,2}/.test(text.slice(before.end, c.start))) before = null;
  if (before) return before;
  const after = all.find((l) => l.start >= c.end && l.start - c.end <= 6);
  return after ?? null;
}

const round = (n: number) => Math.round(Math.min(0.95, Math.max(0, n)) * 100) / 100;

/**
 * The expiry date in OCR text, or null when there is none worth showing.
 * `today` is the local ISO date (see `toLocalIsoDate`).
 */
export function findExpiryDate(raw: string, today: IsoDate): FoundDate | null {
  const { text, fixedAt } = prepare(raw);
  const all = labels(text);
  const scored: Array<FoundDate & { order: number }> = [];

  for (const c of candidates(text, today)) {
    const label = labelFor(c, all, text);
    if (label?.kind === 'ignore') continue;
    let confidence = c.base;
    if (label) confidence += 0.15;
    if (fixedAt.slice(c.start, c.end).some(Boolean)) confidence -= 0.1;
    // Well past, or many years ahead: possible, but more likely a misread.
    if (c.date < addDays(today, -30)) confidence -= 0.25;
    if (c.date > addDays(today, 5 * 366)) confidence -= 0.1;
    const shown =
      label && label.start < c.start ? text.slice(label.start, c.end) : text.slice(c.start, c.end);
    scored.push({
      expiry_date: c.date,
      expiry_kind: label ? (label.kind as ReadKind) : 'best_before',
      expiry_text: shown.replace(/\s+/g, ' ').trim(),
      confidence,
      order: c.start,
    });
  }
  if (scored.length === 0) return null;

  // Several different unlabelled dates (packed on, lot codes…): less sure of any of them.
  const distinct = new Set(scored.map((s) => s.expiry_date));
  if (distinct.size > 1) {
    for (const s of scored) s.confidence -= 0.1;
  }

  // Most confident first; then use by before best before; then the later date,
  // because a pack's other dates (packed, produced) come before its expiry.
  scored.sort(
    (a, b) =>
      b.confidence - a.confidence ||
      Number(b.expiry_kind === 'use_by') - Number(a.expiry_kind === 'use_by') ||
      b.expiry_date.localeCompare(a.expiry_date),
  );
  const best = scored[0]!;
  return {
    expiry_date: best.expiry_date,
    expiry_kind: best.expiry_kind,
    expiry_text: best.expiry_text,
    confidence: round(best.confidence),
  };
}
