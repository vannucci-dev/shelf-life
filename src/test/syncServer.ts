import type { SyncedTable } from '../db';
import { SyncError, type SyncRemote } from '../sync/remote';
import type { ServerRow } from '../sync/rows';

/**
 * An in-memory stand-in for the Supabase tables, with the same sync rules as
 * the migration in supabase/migrations:
 * - `synced_at` is stamped by the server on every write, in Postgres' own
 *   `+00:00` format with microseconds;
 * - updates are merged field by field (`merge_fields`, task 21): the newer
 *   stamp in `field_updated_at` wins, and rows pushed without a map of their
 *   own fall back to last write wins per record;
 * - row-level security: each user sees and writes their household's rows
 *   (settings: their own), and "added by" (`owner_id`) never changes;
 * - overrides are unique per household and barcode;
 * - like Supabase Realtime, `watch` tells each user about writes to rows they
 *   can see, from any device (but not when it connects).
 *
 * Everyone is in a household of their own unless `joinHousehold` says otherwise.
 */
export class FakeSyncServer {
  readonly tables: Record<SyncedTable, Map<string, ServerRow>> = {
    items: new Map(),
    settings: new Map(),
    overrides: new Map(),
    recipes: new Map(),
  };
  /** While true, every call fails like a dropped connection. */
  offline = false;
  /** Rows matching this are refused as invalid, like a failed check constraint. */
  rejectWhen: (table: SyncedTable, row: Record<string, unknown>) => boolean = () => false;
  readonly calls: { op: 'push' | 'pull'; table: SyncedTable; rows: number }[] = [];
  private readonly households = new Map<string, string>();
  private readonly removedFrom = new Map<string, string | null>();
  private readonly watchers = new Set<{ userId: string; onChange: () => void }>();
  private moves = 0;
  private clock = Date.parse('2026-12-01T10:00:00Z');
  private micros = 0;

  /** Puts `userId` in the same household as `memberId`. */
  joinHousehold(userId: string, memberId: string, { bringItems = false } = {}) {
    const from = this.householdOf(userId);
    const to = this.householdOf(memberId);
    if (bringItems) {
      // Like join_household: moving a row stamps a new synced_at.
      for (const table of ['items', 'overrides', 'recipes'] as const) {
        for (const row of this.tables[table].values()) {
          if (row.household_id === from) {
            this.tables[table].set(row.id, { ...row, household_id: to, synced_at: this.stamp() });
          }
        }
      }
    }
    this.households.set(userId, to);
    this.removedFrom.set(userId, null);
  }

  /** Moves `userId` into a new household of their own, as leaving or being removed does. */
  leaveHousehold(userId: string, { removedFrom = null as string | null } = {}) {
    this.households.set(userId, `${userId}:${++this.moves}`);
    this.removedFrom.set(userId, removedFrom);
  }

  householdOf(userId: string): string {
    return this.households.get(userId) ?? userId;
  }

  /** The API as one signed-in user sees it. */
  remoteFor(userId: string): SyncRemote {
    return {
      push: async (table, rows) => {
        this.checkOnline();
        this.calls.push({ op: 'push', table, rows: rows.length });
        for (const row of rows) {
          if (row.owner_id !== userId) throw new SyncError('RLS', { permanent: true });
          if (this.rejectWhen(table, row)) {
            throw new SyncError('new row violates check constraint', { permanent: true });
          }
        }
        const household = this.householdOf(userId);
        // One statement: all rows or none.
        const writes = rows.map((row) => [row, this.findExisting(table, row, household)] as const);
        for (const [, existing] of writes) {
          if (existing && !this.canSee(table, existing, userId)) {
            throw new SyncError('RLS', { permanent: true });
          }
        }
        for (const [row, existing] of writes) {
          const pushed = { ...row, household_id: household } as unknown as ServerRow;
          const stored = existing ? mergeFields(existing, pushed) : insertRow(pushed);
          if (!stored) continue;
          if (existing) this.tables[table].delete(existing.id);
          const written = { ...stored, synced_at: this.stamp() };
          this.tables[table].set(stored.id, written);
          this.notify(table, written);
        }
      },

      pull: async (table, after, limit) => {
        this.checkOnline();
        const rows = [...this.tables[table].values()]
          .filter((row) => this.canSee(table, row, userId))
          .filter((row) => after === undefined || micros(row.synced_at) > micros(after))
          .sort((a, b) => micros(a.synced_at) - micros(b.synced_at) || a.id.localeCompare(b.id))
          .slice(0, limit)
          .map((row) => structuredClone(row));
        this.calls.push({ op: 'pull', table, rows: rows.length });
        return rows;
      },

      watch: (onChange) => {
        const watcher = { userId, onChange };
        this.watchers.add(watcher);
        return () => this.watchers.delete(watcher);
      },

      membership: async () => {
        this.checkOnline();
        return {
          householdId: this.householdOf(userId),
          removedFrom: this.removedFrom.get(userId) ?? null,
        };
      },
    };
  }

  row(table: SyncedTable, id: string): ServerRow | undefined {
    return this.tables[table].get(id);
  }

  /** Writes a row directly, as if another device had pushed it. */
  seed(
    table: SyncedTable,
    row: Record<string, unknown> & { id: string; owner_id: string | null; updated_at: string },
  ) {
    const stored = insertRow({
      household_id: row.owner_id ? this.householdOf(row.owner_id) : undefined,
      ...row,
    } as unknown as ServerRow);
    const written = { ...stored, synced_at: this.stamp() };
    this.tables[table].set(row.id, written);
    this.notify(table, written);
  }

  /** Tells watchers who can see `row` that it changed, after the write, like Realtime. */
  private notify(table: SyncedTable, row: ServerRow) {
    for (const watcher of this.watchers) {
      if (this.canSee(table, row, watcher.userId)) setTimeout(watcher.onChange, 0);
    }
  }

  private canSee(table: SyncedTable, row: ServerRow, userId: string): boolean {
    if (table === 'settings') return row.owner_id === userId;
    return row.household_id === this.householdOf(userId);
  }

  private findExisting(table: SyncedTable, row: Record<string, unknown>, household: string) {
    if (table === 'overrides') {
      return [...this.tables.overrides.values()].find(
        (r) => r.household_id === household && r.barcode === row.barcode,
      );
    }
    return this.tables[table].get(row.id as string);
  }

  private checkOnline() {
    if (this.offline) throw new TypeError('Failed to fetch');
  }

  /** Strictly increasing server time, e.g. `2026-12-01T10:00:00.001042+00:00`. */
  private stamp(): string {
    this.micros += 1_042;
    const ms = this.clock + Math.floor(this.micros / 1000);
    const iso = new Date(ms).toISOString(); // …SS.mmmZ
    return `${iso.slice(0, -1)}${String(this.micros % 1000).padStart(3, '0')}+00:00`;
  }
}

/** A timestamp in microseconds, keeping the digits a JS Date drops. */
function micros(value: string): number {
  const fraction = /\.(\d+)/.exec(value)?.[1] ?? '';
  return Date.parse(value) * 1000 + Number(fraction.padEnd(6, '0').slice(3, 6));
}

/** Columns the merge leaves alone, as in the migration's `private.unmerged_columns()`. */
const UNMERGED = new Set([
  'id',
  'owner_id',
  'household_id',
  'created_at',
  'updated_at',
  'synced_at',
  'field_updated_at',
  'time_zone',
]);

type Stamps = Record<string, string>;

function stampsOf(row: Record<string, unknown>): Stamps {
  return (row.field_updated_at as Stamps | null | undefined) ?? {};
}

function isEmpty(map: Stamps): boolean {
  return Object.keys(map).length === 0;
}

/** `merge_fields` on insert: a row without a map gets every field stamped with its updated_at. */
function insertRow(row: ServerRow): ServerRow {
  if (!isEmpty(stampsOf(row))) return row;
  const map: Stamps = {};
  for (const key of Object.keys(row)) if (!UNMERGED.has(key)) map[key] = ms(row.updated_at);
  return { ...row, field_updated_at: map };
}

/**
 * `merge_fields` on update. Returns the row to store, or `null` when the
 * update is skipped (nothing won).
 */
function mergeFields(old: ServerRow, pushed: ServerRow): ServerRow | null {
  const oldMap = stampsOf(old);
  const newMap = stampsOf(pushed);
  // "Added by" stays (household_row_defaults).
  const next: ServerRow = { ...pushed, owner_id: old.owner_id, household_id: old.household_id };

  if (isEmpty(newMap) || JSON.stringify(newMap) === JSON.stringify(oldMap)) {
    if (micros(pushed.updated_at) < micros(old.updated_at)) return null;
    const map = { ...oldMap };
    for (const key of Object.keys(pushed)) {
      if (!UNMERGED.has(key) && JSON.stringify(pushed[key]) !== JSON.stringify(old[key])) {
        map[key] = ms(pushed.updated_at);
      }
    }
    return { ...next, field_updated_at: map };
  }

  const map: Stamps = {};
  let newest = old.updated_at;
  for (const key of Object.keys(pushed)) {
    if (UNMERGED.has(key)) continue;
    const oldAt = oldMap[key] ?? (old.created_at as string);
    const newAt = newMap[key];
    if (newAt !== undefined && micros(newAt) > micros(oldAt)) {
      map[key] = newAt;
      if (micros(newAt) > micros(newest)) newest = newAt;
    } else {
      next[key] = old[key];
      if (oldMap[key] !== undefined) map[key] = oldMap[key];
      if (micros(oldAt) > micros(newest)) newest = oldAt;
    }
  }
  if (next.id !== old.id && micros(pushed.updated_at) < micros(old.updated_at)) next.id = old.id;
  next.updated_at = newest;
  next.field_updated_at = map;

  const { synced_at: _old, ...before } = old;
  const { synced_at: _new, ...after } = next;
  void _old;
  void _new;
  return sameJson(before, after) ? null : next;
}

/** Compares rows as Postgres compares jsonb: key order does not matter. */
function sameJson(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].every(
    (key) => JSON.stringify(a[key] ?? null) === JSON.stringify(b[key] ?? null),
  );
}

/** A timestamp in the device's `…mmmZ` form, as `private.field_stamp` writes it. */
function ms(value: string): string {
  return new Date(Date.parse(value)).toISOString();
}
