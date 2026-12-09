import type { SyncedRecord } from '../domain';

/**
 * Per-field timestamps for merging (task 21, ADR-0007).
 *
 * Every synced record carries `field_updated_at`, a map from field name to the
 * device time that field last changed. When two versions of a record meet, the
 * value with the newer stamp wins for each field. Postgres does the same in the
 * `merge_fields` trigger, so a device and the server agree on the result.
 *
 * A field with no stamp counts as changed when the record was created. A
 * record with no map at all (written before task 21) counts every field as
 * changed at its `updated_at`, which is also what the migration stamped on the
 * server's copy.
 */

/**
 * Fields that are not merged: identity, ownership and bookkeeping. `created_by`
 * only ever comes from the server, so the server's copy always wins.
 */
const UNMERGED = new Set([
  'id',
  'owner_id',
  'created_by',
  'created_at',
  'updated_at',
  'field_updated_at',
]);

export type FieldStamps = Record<string, string>;

type Fields = Record<string, unknown>;

function fieldsOf(record: SyncedRecord): Fields {
  return record as unknown as Fields;
}

/** The time `field` of `record` last changed. */
export function stampOf(record: SyncedRecord, field: string): string {
  const map = record.field_updated_at;
  if (!map) return record.updated_at;
  return map[field] ?? record.created_at;
}

/** True when `record` has its own stamp for `field` (a record without a map stamps every field). */
function hasStamp(record: SyncedRecord, field: string): boolean {
  return !record.field_updated_at || record.field_updated_at[field] !== undefined;
}

/** True when `a` is a later time than `b`. */
function isLater(a: string, b: string): boolean {
  return Date.parse(a) > Date.parse(b);
}

/** JSON with object keys sorted, so `{a, b}` and `{b, a}` compare equal. */
function stableJson(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0)))
      : v,
  );
}

/** Field values are compared as JSON; an absent optional field equals `null`. */
export function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if ((a === undefined || a === null) && (b === undefined || b === null)) return true;
  return stableJson(a) === stableJson(b);
}

function mergedFields(...records: SyncedRecord[]): string[] {
  const names = new Set<string>();
  for (const record of records) {
    for (const key of Object.keys(record)) names.add(key);
    for (const key of Object.keys(record.field_updated_at ?? {})) names.add(key);
  }
  return [...names].filter((name) => !UNMERGED.has(name));
}

/**
 * The map for `next`, a local edit of `previous` made at `at`: every field
 * whose value changed gets `at`, the rest keep their stamps. A new record
 * (no `previous`) stamps every field it has.
 */
export function stampChanges(
  previous: SyncedRecord | undefined,
  next: SyncedRecord,
  at: string,
): FieldStamps {
  const map: FieldStamps = {};
  if (previous) {
    for (const field of mergedFields(previous)) {
      if (hasStamp(previous, field)) map[field] = stampOf(previous, field);
    }
  }
  const before = previous ? fieldsOf(previous) : {};
  const after = fieldsOf(next);
  for (const field of mergedFields(next, ...(previous ? [previous] : []))) {
    if (!previous || !sameValue(before[field], after[field])) map[field] = at;
  }
  return map;
}

export interface MergeResult<T extends SyncedRecord> {
  merged: T;
  /** True when at least one local field is newer than the remote one, so the record still has to be pushed. */
  localWins: boolean;
}

/**
 * Merges a local record with the server's version of it, field by field.
 * Equal stamps go to the server's value, as they do in Postgres. The result
 * keeps the server's identity fields, and its `updated_at` is the newest stamp.
 */
export function mergeRecords<T extends SyncedRecord>(local: T, remote: T): MergeResult<T> {
  const localFields = fieldsOf(local);
  const merged: Fields = { ...fieldsOf(remote) };
  const map: FieldStamps = {};
  let newest = remote.updated_at;
  let localWins = false;

  for (const field of mergedFields(local, remote)) {
    const localAt = stampOf(local, field);
    const remoteAt = stampOf(remote, field);
    const localNewer = isLater(localAt, remoteAt);
    if (localNewer) {
      localWins = true;
      if (localFields[field] === undefined) delete merged[field];
      else merged[field] = localFields[field];
    }
    const [winner, at] = localNewer ? [local, localAt] : [remote, remoteAt];
    // Like the server, keep only stamps the winning side really has.
    if (hasStamp(winner, field)) map[field] = at;
    if (isLater(at, newest)) newest = at;
  }

  merged.updated_at = newest;
  merged.field_updated_at = map;
  return { merged: merged as unknown as T, localWins };
}
