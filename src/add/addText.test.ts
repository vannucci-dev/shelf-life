import { describe, expect, it } from 'vitest';
import { chipDate, fullDate, thisNoun } from './addText';

describe('words on Check your items', () => {
  it('names the duplicate by its last word', () => {
    expect(thisNoun('Semi-skimmed milk')).toBe('this milk');
    expect(thisNoun('Chopped tomatoes')).toBe('these tomatoes');
    expect(thisNoun('Basil pesto')).toBe('this pesto');
    expect(thisNoun('Swiss')).toBe('this swiss');
  });

  it('shows a row’s date compactly, with the month and year when far off', () => {
    expect(chipDate('use_by', '2026-12-15', '2026-12-08')).toBe('Use by 15 Dec');
    expect(chipDate('best_before', '2027-08-01', '2026-12-08')).toBe('Best before Aug 2027');
    expect(chipDate('estimated', '2026-12-13', '2026-12-08')).toBe('Good until ~13 Dec');
    expect(chipDate('best_before', '', '2026-12-08')).toBe('Add date');
    expect(fullDate('2026-12-13', true)).toBe('~13 Dec 2026');
  });
});
