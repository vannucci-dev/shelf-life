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
  /**
   * The user's household (task 22), so the device notices when it changed.
   * `removedFrom` names the household the owner removed them from, if they
   * were. Optional: without it the device never switches households.
   */
  membership?(): Promise<Membership | null>;
  /**
   * Calls `onChange` whenever a row this user can see is written on the
   * server, by any device in the household, and when the connection behind it
   * (re)connects, since writes may have been missed while it was down. The
   * device then syncs instead of waiting for its next timed run. Returns a
   * function that stops watching. Optional: without it the device only syncs
   * on its timer and on focus.
   */
  watch?(onChange: () => void): () => void;
}

export interface Membership {
  householdId: string;
  removedFrom: string | null;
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

    watch(onChange) {
      // Supabase Realtime sends a change only to users whose row-level
      // security lets them read the row, so this hears exactly the user's
      // household (and their own settings). The payload is ignored: the next
      // sync pulls the rows the usual way.
      const channel = client.channel(`sync-${crypto.randomUUID()}`);
      for (const table of Object.values(SERVER_TABLES)) {
        channel.on('postgres_changes', { event: '*', schema: 'public', table }, () => onChange());
      }
      channel.subscribe((status) => {
        if (status === 'SUBSCRIBED') onChange();
      });
      return () => {
        void client.removeChannel(channel);
      };
    },

    async membership() {
      const { data, error } = await client.rpc('my_membership');
      if (error) throw toSyncError(error);
      const row = data as { household_id?: string; removed_from?: string | null } | null;
      return row?.household_id
        ? { householdId: row.household_id, removedFrom: row.removed_from ?? null }
        : null;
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
