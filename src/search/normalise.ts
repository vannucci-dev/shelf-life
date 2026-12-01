/** Lowercase, trimmed, accents removed and spaces collapsed: "  Jalapeño " → "jalapeno". */
export function normaliseName(name: string): string {
  return name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();
}
