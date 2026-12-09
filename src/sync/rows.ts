import type { SyncedTable } from '../db';
import { FORMER_MEMBER, type SyncedRecord } from '../domain';

/**
 * Mapping between local records and server rows (task 9).
 *
 * Locally every row belongs to the device owner (`'local'`), and settings use
 * that id as their key. Who really added an item is kept in `created_by`. On the server both are the signed-in user's id. Optional
 * fields are absent locally and `null` on the server, and the server returns
 * timestamps as `+00:00` with microseconds, which are normalised to the
 * device's `…Z` form so that string comparisons for last-write-wins hold.
 */

/** A row as stored in Postgres. `synced_at` is stamped by the server on every write. */
export type ServerRow = Record<string, unknown> & {
  id: string;
  owner_id: string | null;
  updated_at: string;
  synced_at: string;
};

/** The Postgres table behind each local table. */
export const SERVER_TABLES: Readonly<Record<SyncedTable, string>> = {
  items: 'items',
  settings: 'settings',
  overrides: 'user_product_overrides',
  recipes: 'saved_recipes',
};

const RECORD_COLUMNS = [
  'id',
  'owner_id',
  'created_at',
  'updated_at',
  'deleted_at',
  'field_updated_at',
] as const;

/** Columns that are not merged per field (the `merge_fields` trigger skips the same ones). */
const UNMERGED_COLUMNS = new Set([
  'id',
  'owner_id',
  'created_at',
  'updated_at',
  'field_updated_at',
]);

/**
 * The columns each table sends. Only these go to the server, so a stray local
 * field can't make Postgres reject the row. Server-only columns (`synced_at`,
 * `settings.time_zone`) are left for the server to fill.
 */
export const SERVER_COLUMNS: Readonly<Record<SyncedTable, readonly string[]>> = {
  items: [
    ...RECORD_COLUMNS,
    'name',
    'product_id',
    'category',
    'location',
    'quantity',
    'unit',
    'expiry_date',
    'expiry_kind',
    'opened_at',
    'effective_expiry',
    'thumbnail_path',
    'notes',
    'source',
    'extraction_confidence',
    'status',
    'finished_at',
  ],
  settings: [
    ...RECORD_COLUMNS,
    'expiring_soon_days',
    'digest_time',
    'notifications_enabled',
    'dietary',
    'keep_photos',
  ],
  overrides: [...RECORD_COLUMNS, 'barcode', 'name', 'category', 'default_location'],
  recipes: [
    ...RECORD_COLUMNS,
    'title',
    'ingredients',
    'steps',
    'minutes',
    'tags',
    'source',
    'source_url',
  ],
};

const TIMESTAMP_COLUMNS = new Set(['created_at', 'updated_at', 'deleted_at', 'finished_at']);

/** Local record → server row, owned by `userId`. Missing optional fields are sent as `null` so clearing one syncs. */
export function toServerRow(
  table: SyncedTable,
  record: SyncedRecord,
  userId: string,
): Record<string, unknown> {
  const source = record as unknown as Record<string, unknown>;
  const row: Record<string, unknown> = {};
  for (const column of SERVER_COLUMNS[table]) row[column] = source[column] ?? null;
  row.owner_id = userId;
  // A record from before task 21 has no map: every field counts as changed at
  // its updated_at, which is what the server stamped on its own copy.
  if (!record.field_updated_at) {
    const map: Record<string, string> = {};
    for (const column of SERVER_COLUMNS[table]) {
      if (!UNMERGED_COLUMNS.has(column)) map[column] = record.updated_at;
    }
    row.field_updated_at = map;
  }
  // Settings are one row per owner, keyed by the owner id (`check (id = owner_id)`).
  if (table === 'settings') row.id = userId;
  return row;
}

/** Server row → local record, owned by `localOwnerId`. */
export function fromServerRow(
  table: SyncedTable,
  row: ServerRow,
  localOwnerId: string,
): SyncedRecord {
  const record: Record<string, unknown> = {};
  for (const column of SERVER_COLUMNS[table]) {
    let value = row[column];
    if (value === null || value === undefined) continue;
    if (TIMESTAMP_COLUMNS.has(column)) value = normaliseTimestamp(value as string);
    // PostgREST may send `numeric` as a string to keep its precision.
    if (column === 'quantity' && typeof value === 'string') value = Number(value);
    record[column] = value;
  }
  record.owner_id = localOwnerId;
  if (table === 'settings') record.id = localOwnerId;
  // Who added an item (Req 11.13) or saved a recipe. The server's owner_id is
  // null once that person deleted their account.
  if (table === 'items' || table === 'recipes') {
    record.created_by = typeof row.owner_id === 'string' ? row.owner_id : FORMER_MEMBER;
  }
  return record as unknown as SyncedRecord;
}

/** `2026-12-01T20:41:44.12+00:00` → `2026-12-01T20:41:44.120Z`. */
export function normaliseTimestamp(value: string): string {
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? value : new Date(ms).toISOString();
}
