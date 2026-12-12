import { describe, expect, it } from 'vitest';
import { findExpiryDate } from './parseDate';

const TODAY = '2026-12-12';
const read = (text: string) => findExpiryDate(text, TODAY);

describe('findExpiryDate', () => {
  it.each([
    // [label text as OCR returns it, date, kind]
    ['BEST BEFORE 14 MAR 2027', '2027-03-14', 'best_before'],
    ['Best Before End: 14/03/2027', '2027-03-14', 'best_before'],
    ['USE BY 18.12.26', '2026-12-18', 'use_by'],
    ['Use by\n18 DEC 2026', '2026-12-18', 'use_by'],
    ['UB 20/12/26', '2026-12-20', 'use_by'],
    ['BBE 21-01-2027', '2027-01-21', 'best_before'],
    ['B.B.E. 21.01.27', '2027-01-21', 'best_before'],
    ['EXP 2027-06-30', '2027-06-30', 'best_before'],
    ['EXPIRY DATE 30/06/2027', '2027-06-30', 'best_before'],
    ['Best before 4th January 2027', '2027-01-04', 'best_before'],
    ['14MAR27 L2345', '2027-03-14', 'best_before'],
    ['BB 14 03 27', '2027-03-14', 'best_before'],
  ])('reads %j', (text, date, kind) => {
    const found = read(text);
    expect(found).toMatchObject({ expiry_date: date, expiry_kind: kind });
    expect(found!.confidence).toBeGreaterThanOrEqual(0.7);
  });

  it('reads day/month/year the UK way round', () => {
    expect(read('BB 04/05/27')?.expiry_date).toBe('2027-05-04');
  });

  it.each([
    ['BB 03/27', '2027-03-31'],
    ['BEST BEFORE END MAR 2027', '2027-03-31'],
    ['BBE FEB 2028', '2028-02-29'],
    ['Best before end 11/2027', '2027-11-30'],
    ['BB SEPT 27', '2027-09-30'],
  ])('reads month and year %j as the last day of the month', (text, date) => {
    expect(read(text)).toMatchObject({ expiry_date: date, expiry_kind: 'best_before' });
  });

  it('gives a day and month with no year the nearest year, preferring the future', () => {
    expect(read('USE BY 05 JAN')?.expiry_date).toBe('2027-01-05');
    expect(read('USE BY 10 DEC')?.expiry_date).toBe('2026-12-10');
    expect(read('USE BY 20/12')?.expiry_date).toBe('2026-12-20');
  });

  it('fixes digits OCR reads as letters, with a little less confidence', () => {
    const clean = read('USE BY 10/03/27')!;
    const fixed = read('USE BY 1O/O3/27')!;
    expect(fixed.expiry_date).toBe('2027-03-10');
    expect(fixed.confidence).toBeLessThan(clean.confidence);
    expect(read('BEST BEFORE I4 0CT 2O27')?.expiry_date).toBe('2027-10-14');
    expect(read('BB 3I/O5/27')?.expiry_date).toBe('2027-05-31');
  });

  it('splits a label stuck to its date', () => {
    expect(read('BB03/27')).toMatchObject({ expiry_date: '2027-03-31' });
    expect(read('EXP12.03.27')).toMatchObject({ expiry_date: '2027-03-12' });
  });

  it('ignores display until, sell by and packing dates', () => {
    expect(read('DISPLAY UNTIL 15/12/26\nUSE BY 18/12/26')).toMatchObject({
      expiry_date: '2026-12-18',
      expiry_kind: 'use_by',
    });
    expect(read('PACKED ON 01/12/26 BEST BEFORE 01/06/27')?.expiry_date).toBe('2027-06-01');
    expect(read('Sell by 15/12/26')).toBeNull();
    expect(read('Display until 15 DEC')).toBeNull();
  });

  it('keeps the use by on a label that has a best before too', () => {
    expect(read('USE BY 14/12/26 BEST BEFORE 20/12/26')?.expiry_kind).toBe('use_by');
  });

  it('is unsure of an unlabelled date, so Claude gets asked', () => {
    const found = read('L 2345 14/03 22:15');
    expect(found?.confidence ?? 0).toBeLessThan(0.7);
  });

  it('is unsure when there are several unlabelled dates, and picks the later', () => {
    const found = read('01/12/26 08/12/26');
    expect(found?.expiry_date).toBe('2026-12-08');
    expect(found!.confidence).toBeLessThan(0.7);
  });

  it('finds no date in text without one', () => {
    expect(read('')).toBeNull();
    expect(read('Heinz Baked Beans in tomato sauce 415g')).toBeNull();
    expect(read('Energy 1234kJ / 295kcal per 100g')).toBeNull();
    expect(read('BB')).toBeNull();
  });

  it('rejects impossible and far-off dates', () => {
    expect(read('USE BY 31/02/27')).toBeNull();
    expect(read('BB 14/13/27')?.expiry_date).not.toBe('2027-13-14');
    expect(read('BEST BEFORE 01/01/2099')).toBeNull();
    expect(read('BEST BEFORE 01/01/2019')).toBeNull();
  });

  it('is less sure of a date well in the past', () => {
    const past = read('USE BY 01/09/26')!;
    expect(past.expiry_date).toBe('2026-09-01');
    expect(past.confidence).toBeLessThan(0.7);
  });

  it('keeps what it read for the message', () => {
    expect(read('Ingredients...\nBest  before   14 MAR 2027\nL123')?.expiry_text).toBe(
      'BEST BEFORE 14 MAR 2027',
    );
  });
});
