import { describe, expect, it } from 'vitest';
import { expandUpcE, normaliseBarcode } from './gtin';

describe('normaliseBarcode', () => {
  it('keeps a valid EAN-13', () => {
    expect(normaliseBarcode('5000159484695')).toBe('5000159484695');
  });

  it('rejects a wrong check digit', () => {
    expect(normaliseBarcode('5000159484694')).toBeNull();
  });

  it('pads UPC-A to 13 digits so it matches the EAN-13 reading of the same code', () => {
    expect(normaliseBarcode('036000291452', 'upc_a')).toBe('0036000291452');
    expect(normaliseBarcode('0036000291452', 'ean_13')).toBe('0036000291452');
  });

  it('keeps EAN-8 and GTIN-14', () => {
    expect(normaliseBarcode('96385074')).toBe('96385074');
    expect(normaliseBarcode('10012345678902')).toBe('10012345678902');
  });

  it('expands UPC-E to its 13-digit GTIN', () => {
    expect(normaliseBarcode('04252614', 'upc_e')).toBe('0042100005264');
  });

  it('ignores spaces and dashes in typed codes', () => {
    expect(normaliseBarcode(' 5 000159-484695 ')).toBe('5000159484695');
  });

  it('rejects other lengths and non-digits', () => {
    expect(normaliseBarcode('12345')).toBeNull();
    expect(normaliseBarcode('https://example.com')).toBeNull();
    expect(normaliseBarcode('')).toBeNull();
  });
});

describe('expandUpcE', () => {
  it.each([
    ['01234505', '012000003455'],
    ['01234531', '012300000451'],
    ['01234543', '012340000053'],
    ['01234558', '012345000058'],
  ])('expands %s to %s', (upcE, upcA) => {
    expect(expandUpcE(upcE)).toBe(upcA);
  });

  it('rejects codes with number system other than 0 or 1', () => {
    expect(expandUpcE('21234505')).toBeNull();
  });
});
