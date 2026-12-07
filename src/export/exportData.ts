import type { Item, SavedRecipe, Settings } from '../domain';

/**
 * Client-side export of the user's data (Req 7.4, design §5). Pure functions, so
 * the format is unit-tested without a browser; `downloadFile` does the saving.
 *
 * Both formats include used and thrown-away items as well as active ones, with
 * their `status`, so an export is a complete copy of the user's inventory history.
 */

/** CSV columns, in order. Internal fields (ids, owner, sync stamps) are left out. */
export const CSV_COLUMNS = [
  'name',
  'location',
  'quantity',
  'unit',
  'expiry_date',
  'expiry_kind',
  'effective_expiry',
  'opened_at',
  'category',
  'status',
  'notes',
  'source',
  'created_at',
  'finished_at',
] as const satisfies readonly (keyof Item)[];

/**
 * Quotes a field when it holds a comma, quote or line break (RFC 4180). A leading
 * `= + - @` or tab is prefixed with `'` so a spreadsheet shows it as text rather
 * than running it as a formula.
 */
export function csvField(value: unknown): string {
  if (value === undefined || value === null) return '';
  let text = String(value);
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** Byte order mark, so Excel opens the file as UTF-8. */
const BOM = String.fromCharCode(0xfeff);

/** A CSV with a header row and CRLF line endings. Starts with a BOM so Excel reads UTF-8. */
export function itemsToCsv(items: readonly Item[]): string {
  const rows = [
    CSV_COLUMNS.join(','),
    ...items.map((item) => CSV_COLUMNS.map((c) => csvField(item[c])).join(',')),
  ];
  return `${BOM}${rows.join('\r\n')}\r\n`;
}

export interface JsonExport {
  app: 'shelf-life';
  format_version: 1;
  exported_at: string;
  settings: Settings;
  items: Item[];
  saved_recipes: SavedRecipe[];
}

/** Everything the user owns, as pretty-printed JSON. Suitable for a future import. */
export function toJsonExport(
  items: readonly Item[],
  settings: Settings,
  exportedAt: string,
  savedRecipes: readonly SavedRecipe[] = [],
): string {
  const data: JsonExport = {
    app: 'shelf-life',
    format_version: 1,
    exported_at: exportedAt,
    settings,
    items: [...items],
    saved_recipes: [...savedRecipes],
  };
  return `${JSON.stringify(data, null, 2)}\n`;
}

/** "shelf-life-2026-12-01.csv" */
export function exportFileName(date: string, extension: 'csv' | 'json'): string {
  return `shelf-life-${date}.${extension}`;
}

/** Saves text as a file through a temporary link. Works offline, since nothing leaves the device. */
export function downloadFile(contents: string, fileName: string, type: string): void {
  const url = URL.createObjectURL(new Blob([contents], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.hidden = true;
  document.body.append(link);
  link.click();
  link.remove();
  // Revoke on the next tick: some browsers start the download asynchronously.
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
