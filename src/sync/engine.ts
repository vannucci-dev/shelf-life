import { SYNCED_TABLES, type PendingChange, type Repository, type SyncedTable } from '../db';
import { SyncError, type SyncRemote } from './remote';
import { fromServerRow, toServerRow } from './rows';

/**
 * The sync engine (task 9, Req 7.2, 7.3, ADR-0002).
 *
 * One run pushes the outbox, then pulls every row the server has written since
 * the last pull. Conflicts are merged per field (task 21, ADR-0007): each
 * record carries `field_updated_at`, Postgres keeps the newer value of each
 * field when a push arrives (the `merge_fields` trigger), and the device merges
 * a pulled row the same way, so its own fields still waiting in the outbox are
 * re-applied on top. Soft deletes are just another field (`deleted_at`), so
 * they propagate the same way.
 *
 * The pull cursor is the server's `synced_at`, not `updated_at`: a device that
 * was offline pushes old `updated_at` values after other devices have pulled
 * past them, but the server stamps `synced_at` when the row arrives.
 */

export interface SyncResult {
  /** Records sent to the server. */
  pushed: number;
  /** Server rows stored on this device. */
  pulled: number;
  /** Records the server refused as invalid. They are dropped from the outbox so they can't block sync. */
  rejected: number;
  /**
   * Set when this run found the device in a different household than last
   * time (task 22): the old household's rows were cleared before pulling the
   * new one. `removedFrom` names the household if the owner removed the user.
   */
  householdChanged?: { removedFrom: string | null };
}

export interface SyncEngineOptions {
  repo: Repository;
  remote: SyncRemote;
  /** The signed-in user's id. */
  userId: string;
  /** Rows per pull request. */
  pageSize?: number;
  /**
   * How far back before the cursor each pull starts. `synced_at` is stamped
   * when a row is written but becomes visible when its transaction commits, so
   * a slow concurrent write can land just behind the cursor. Re-reading a few
   * seconds is cheap and harmless, since applying a row twice changes nothing.
   */
  overlapMs?: number;
}

export interface SyncEngine {
  sync(): Promise<SyncResult>;
}

const PUSH_BATCH = 200;

/**
 * Items pulled before `created_by` was kept lack it, so every item is pulled
 * once more (from no cursor) and this key records that it was done.
 */
export const CREATED_BY_BACKFILL_KEY = 'backfill:items_created_by';

export function createSyncEngine({
  repo,
  remote,
  userId,
  pageSize = 500,
  overlapMs = 5_000,
}: SyncEngineOptions): SyncEngine {
  const localOwner = repo.ownerId;

  async function push(): Promise<Pick<SyncResult, 'pushed' | 'rejected'>> {
    const changes = await repo.sync.pending();
    let pushed = 0;
    let rejected = 0;

    // Entries whose record is gone (e.g. cleared) have nothing to send.
    const gone = changes.filter((c) => !c.record).map((c) => c.entry);
    if (gone.length) await repo.sync.ack(gone);

    for (const table of SYNCED_TABLES) {
      const forTable = changes.filter((c) => c.entry.table === table && c.record);
      for (let i = 0; i < forTable.length; i += PUSH_BATCH) {
        const batch = forTable.slice(i, i + PUSH_BATCH);
        const result = await pushBatch(table, batch);
        pushed += result.pushed;
        rejected += result.rejected;
      }
    }
    return { pushed, rejected };
  }

  async function pushBatch(table: SyncedTable, batch: PendingChange[]) {
    const rows = batch.map((c) => toServerRow(table, c.record!, userId));
    try {
      await remote.push(table, rows);
      await repo.sync.ack(batch.map((c) => c.entry));
      return { pushed: batch.length, rejected: 0 };
    } catch (error) {
      if (!(error instanceof SyncError && error.permanent)) throw error;
    }

    // The server refused the batch. Send the rows one at a time so one bad row
    // doesn't hold back the rest, and drop any the server refuses on its own.
    let pushed = 0;
    let rejected = 0;
    for (const [index, change] of batch.entries()) {
      try {
        await remote.push(table, [rows[index]!]);
        pushed++;
      } catch (error) {
        if (!(error instanceof SyncError && error.permanent)) throw error;
        console.warn(`Sync: the server refused ${table} ${change.entry.record_id}`, error);
        rejected++;
      }
      await repo.sync.ack([change.entry]);
    }
    return { pushed, rejected };
  }

  async function pull(): Promise<number> {
    let pulled = 0;
    for (const table of SYNCED_TABLES) {
      const cursorKey = `cursor:${table}`;
      const backfill = table === 'items' && !(await repo.sync.getState(CREATED_BY_BACKFILL_KEY));
      const cursor = backfill ? undefined : await repo.sync.getState(cursorKey);
      let after =
        cursor && overlapMs > 0 ? new Date(Date.parse(cursor) - overlapMs).toISOString() : cursor;
      for (;;) {
        const rows = await remote.pull(table, after, pageSize);
        if (rows.length === 0) break;
        const records = rows.map((row) => fromServerRow(table, row, localOwner));
        pulled += await repo.sync.applyRemote(table, records);
        // Keep the server's own string: it has microseconds, a JS Date doesn't.
        after = rows[rows.length - 1]!.synced_at;
        await repo.sync.setState(cursorKey, after);
        if (rows.length < pageSize) break;
      }
      if (backfill) await repo.sync.setState(CREATED_BY_BACKFILL_KEY, 'done');
    }
    return pulled;
  }

  return {
    async sync() {
      const switched = await repo.sync.linkAccount(userId);
      if (switched) console.info('Sync: signed in to a different account; cleared this device.');
      // Before pushing: changes to the old household's rows would be refused,
      // and new rows would land in the new household.
      const membership = remote.membership ? await remote.membership() : null;
      const moved = membership ? await repo.sync.linkHousehold(membership.householdId) : false;
      if (moved) console.info('Sync: this account moved to another household; cleared its rows.');
      const { pushed, rejected } = await push();
      const pulled = await pull();
      const result: SyncResult = { pushed, pulled, rejected };
      if (moved) result.householdChanged = { removedFrom: membership!.removedFrom };
      return result;
    },
  };
}
