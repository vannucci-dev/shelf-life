/**
 * Retail barcode helpers. Detectors disagree on how they report the same
 * product (zxing calls a 0-prefixed EAN-13 "UPC-A", for example), so every
 * code is normalised to one GTIN string before it reaches the tray. That keeps
 * the tray free of duplicates and gives barcode lookup (task 11) a stable key.
 */

/** The formats the scanner asks for: the ones printed on groceries. */
export type RetailFormat = 'ean_13' | 'ean_8' | 'upc_a' | 'upc_e';

export const RETAIL_FORMATS: readonly RetailFormat[] = ['ean_13', 'ean_8', 'upc_a', 'upc_e'];

/** GS1 check digit (mod 10, weights 3 and 1 from the right) of all digits but the last. */
function checkDigitOk(digits: string): boolean {
  let sum = 0;
  for (let i = digits.length - 2, weight = 3; i >= 0; i--, weight = weight === 3 ? 1 : 3) {
    sum += Number(digits[i]) * weight;
  }
  return (10 - (sum % 10)) % 10 === Number(digits[digits.length - 1]);
}

/** Expands an 8-digit UPC-E code to its 12-digit UPC-A form, or null if it isn't one. */
export function expandUpcE(code: string): string | null {
  if (!/^[01]\d{7}$/.test(code)) return null;
  const [ns, d1, d2, d3, d4, d5, d6, check] = code as unknown as string[];
  let body: string;
  if (d6 === '0' || d6 === '1' || d6 === '2') body = `${d1}${d2}${d6}0000${d3}${d4}${d5}`;
  else if (d6 === '3') body = `${d1}${d2}${d3}00000${d4}${d5}`;
  else if (d6 === '4') body = `${d1}${d2}${d3}${d4}00000${d5}`;
  else body = `${d1}${d2}${d3}${d4}${d5}0000${d6}`;
  return `${ns}${body}${check}`;
}

/**
 * Normalises a scanned or typed code to a GTIN: 13 digits for EAN-13, UPC-A
 * and UPC-E (UPC codes gain a leading 0), 8 digits for EAN-8 and 14 for
 * GTIN-14. Returns null when the code isn't a retail barcode or its check
 * digit is wrong, which also filters out most misreads.
 *
 * Without a format, an 8-digit code is read as EAN-8 (typed codes are almost
 * always the digits under an EAN barcode).
 */
export function normaliseBarcode(raw: string, format?: RetailFormat): string | null {
  const code = raw.replace(/[\s-]/g, '');
  if (!/^\d+$/.test(code)) return null;

  if (format === 'upc_e') {
    const upcA = expandUpcE(code);
    return upcA && checkDigitOk(upcA) ? `0${upcA}` : null;
  }

  switch (code.length) {
    case 8:
    case 13:
    case 14:
      return checkDigitOk(code) ? code : null;
    case 12:
      return checkDigitOk(code) ? `0${code}` : null;
    default:
      return null;
  }
}
