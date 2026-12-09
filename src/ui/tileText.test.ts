import { describe, expect, it } from 'vitest';
import { tileText } from './tileText';

const today = '2026-12-08';

describe('tileText', () => {
  it('counts days, singular for one', () => {
    expect(tileText('2026-12-09', today)).toEqual({ big: '1', small: 'day' });
    expect(tileText('2026-12-14', today)).toEqual({ big: '6', small: 'days' });
  });

  it('says Today and Expired without a number', () => {
    expect(tileText(today, today)).toEqual({ big: null, small: 'Today' });
    expect(tileText('2026-12-06', today)).toEqual({ big: null, small: 'Expired' });
  });

  it('shows the month and year for dates far ahead', () => {
    expect(tileText('2027-03-15', today)).toEqual({ big: 'Mar', small: '2027' });
  });

  it('shows a dash with no date', () => {
    expect(tileText(null, today)).toEqual({ big: '–', small: '' });
  });
});
