import { describe, expect, it } from 'vitest';
import { fullDate, thisNoun } from './addText';

describe('words on the scan sheet', () => {
  it('names the duplicate by its last word', () => {
    expect(thisNoun('Semi-skimmed milk')).toBe('this milk');
    expect(thisNoun('Chopped tomatoes')).toBe('these tomatoes');
    expect(thisNoun('Basil pesto')).toBe('this pesto');
    expect(thisNoun('Swiss')).toBe('this swiss');
  });

  it('shows the full date, with ~ for an estimate', () => {
    expect(fullDate('2026-12-13', true)).toBe('~13 Dec 2026');
    expect(fullDate('2027-08-01')).toBe('1 Aug 2027');
  });
});
