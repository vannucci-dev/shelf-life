import type { SupabaseClient } from '@supabase/supabase-js';
import type { SyncedTable } from '../db';
import { getSupabaseClient } from '../supabase/client';
import { SERVER_TABLES, type ServerRow } from './rows';

/**
 * The server side of sync, behind a small interface so the engine can be
 * tested against an in-memory server. Row-level security scopes every call
 * to the signed-in user's household (settings to the user).
 */
export interface SyncRemote {
  /** Inserts or updates rows. The server merges an update per field, newest stamp wins (task 21). */
  push(table: SyncedTable, rows: readonly Record<string, unknown>[]): Promise<void>;
  /** Rows with `synced_at` after `after` (all rows when undefined), oldest first. */
  pull(table: SyncedTable, after: string | undefined, limit: number): Promise<ServerRow[]>;
}

export class SyncError extends Error {
  /**
   * True when the server rejected the data itself (a check or constraint
   * failed), so retrying the same row can never succeed. False for network,
   * auth and server errors, which are worth retrying on the next sync.
   */
  readonly permanent: boolean;

  constructor(message: string, { permanent = false }: { permanent?: boolean } = {}) {
    super(message);
    this.name = 'SyncError';
    this.permanent = permanent;
  }
}

/** Postgres error classes that mean "this row is invalid": data exceptions, constraint violations, RLS. */
function isPermanent(code: string | undefined): boolean {
  return !!code && (/^2[23]/.test(code) || code === '42501');
}

function toSyncError(error: { message?: string; code?: string }): SyncError {
  return new SyncError(error.message || 'Sync failed', { permanent: isPermanent(error.code) });
}

export function createSupabaseRemote(client: SupabaseClient): SyncRemote {
  return {
    async push(table, rows) {
      if (rows.length === 0) return;
      // Overrides are unique per barcode in a household, and two devices can
      // create one for the same barcode under different ids, so they merge on the
      // barcode instead. The server fills in household_id (task 20).
      const onConflict = table === 'overrides' ? 'household_id,barcode' : 'id';
      const { error } = await client
        .from(SERVER_TABLES[table])
        .upsert(rows as Record<string, unknown>[], { onConflict });
      if (error) throw toSyncError(error);
    },

    async pull(table, after, limit) {
      let query = client.from(SERVER_TABLES[table]).select('*');
      if (after) query = query.gt('synced_at', after);
      const { data, error } = await query
        .order('synced_at', { ascending: true })
        .order('id', { ascending: true })
        .limit(limit);
      if (error) throw toSyncError(error);
      return (data ?? []) as ServerRow[];
    },
  };
}

let remote: SyncRemote | null | undefined;

/** The app-wide sync remote, or `null` when this build has no Supabase settings. */
export function getSyncRemote(): SyncRemote | null {
  if (remote !== undefined) return remote;
  const client = getSupabaseClient();
  remote = client ? createSupabaseRemote(client) : null;
  return remote;
}
