import type { SyncedTable } from '../db';
import { SyncError, type SyncRemote } from '../sync/remote';
import type { ServerRow } from '../sync/rows';

/**
 * An in-memory stand-in for the Supabase tables, with the same sync rules as
 * the migration in supabase/migrations:
 * - `synced_at` is stamped by the server on every write, in Postgres' own
 *   `+00:00` format with microseconds;
 * - an update with an older `updated_at` than the stored row is skipped
 *   (`keep_newest_write`), so last write wins even when pushes arrive late;
 * - row-level security: each user only sees and writes their own rows;
 * - overrides are unique per owner and barcode.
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
  private clock = Date.parse('2026-12-01T10:00:00Z');
  private micros = 0;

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
        // One statement: all rows or none.
        const writes = rows.map((row) => [row, this.findExisting(table, row)] as const);
        for (const [, existing] of writes) {
          if (existing && existing.owner_id !== userId) {
            throw new SyncError('RLS', { permanent: true });
          }
        }
        for (const [row, existing] of writes) {
          if (existing && micros(row.updated_at as string) < micros(existing.updated_at)) continue;
          if (existing) this.tables[table].delete(existing.id);
          const stored = { ...row, synced_at: this.stamp() } as ServerRow;
          this.tables[table].set(stored.id, stored);
        }
      },

      pull: async (table, after, limit) => {
        this.checkOnline();
        const rows = [...this.tables[table].values()]
          .filter((row) => row.owner_id === userId)
          .filter((row) => after === undefined || micros(row.synced_at) > micros(after))
          .sort((a, b) => micros(a.synced_at) - micros(b.synced_at) || a.id.localeCompare(b.id))
          .slice(0, limit)
          .map((row) => structuredClone(row));
        this.calls.push({ op: 'pull', table, rows: rows.length });
        return rows;
      },
    };
  }

  row(table: SyncedTable, id: string): ServerRow | undefined {
    return this.tables[table].get(id);
  }

  /** Writes a row directly, as if another device had pushed it. */
  seed(
    table: SyncedTable,
    row: Record<string, unknown> & { id: string; owner_id: string; updated_at: string },
  ) {
    this.tables[table].set(row.id, { ...row, synced_at: this.stamp() });
  }

  private findExisting(table: SyncedTable, row: Record<string, unknown>) {
    if (table === 'overrides') {
      return [...this.tables.overrides.values()].find(
        (r) => r.owner_id === row.owner_id && r.barcode === row.barcode,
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
