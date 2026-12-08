import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuthState } from '../auth/authContext';
import type { AuthService } from '../auth/authService';
import type { Repository } from '../db';
import { announceHouseholdChange } from '../household/events';
import { createSyncEngine } from './engine';
import type { SyncRemote } from './remote';
import { startSyncLoop, type SyncLoop } from './syncLoop';
import { SYNC_OFF, type SyncNow, type SyncStatus } from './syncStatus';

/**
 * How long after a local change the device pushes it. Short enough that the
 * rest of the household sees it within seconds, long enough that a few taps
 * on a quantity stepper go out in one run.
 */
export const PUSH_DELAY_MS = 1_000;

/** How long to gather change notices from the server before pulling. */
export const PULL_DELAY_MS = 300;

/**
 * Keeps this device in sync while someone is signed in (task 9). Starts the
 * sync loop on sign-in, stops it on sign-out, and reports the latest status.
 * `syncNow` runs one sync on demand and waits for it.
 *
 * Besides the loop's own timer, a sync runs shortly after every local change
 * (so it reaches the server before the phone is put away) and whenever the
 * server says another device wrote a row this user can see, so household
 * members see each other's changes within seconds.
 */
export function useSync(
  getRepo: () => Repository,
  auth: AuthService | null,
  remote: SyncRemote | null,
): { status: SyncStatus; syncNow: SyncNow } {
  const authState = useAuthState(auth);
  const userId = authState.status === 'signed_in' ? authState.user.id : null;
  const [status, setStatus] = useState<{ userId: string; status: SyncStatus } | null>(null);
  const loopRef = useRef<SyncLoop | null>(null);
  const syncNow = useCallback<SyncNow>(() => loopRef.current?.request() ?? Promise.resolve(), []);

  useEffect(() => {
    if (!remote || !userId) return;
    const engine = createSyncEngine({ repo: getRepo(), remote, userId });
    let lastSyncedAt: Date | undefined;
    let cancelled = false;
    const report = (next: SyncStatus) => {
      if (!cancelled) setStatus({ userId, status: next });
    };

    const loop = startSyncLoop({
      run: async () => {
        report({ state: 'syncing', lastSyncedAt });
        try {
          const result = await engine.sync();
          if (result.householdChanged && !cancelled)
            announceHouseholdChange(result.householdChanged);
          lastSyncedAt = new Date();
          report({ state: 'synced', lastSyncedAt });
        } catch (error) {
          report({
            state: 'error',
            message: error instanceof Error ? error.message : String(error),
            lastSyncedAt,
          });
        }
      },
    });
    loopRef.current = loop;

    // A run after the latest local change (debounced), and one shortly after
    // the first server notice of a burst (throttled).
    const pushSoon = delayed(() => void loop.request(), PUSH_DELAY_MS, 'restart');
    const pullSoon = delayed(() => void loop.request(), PULL_DELAY_MS, 'keep');

    const repo = getRepo();
    let seen: Set<string> | undefined;
    const stopOutbox = repo.watch(
      () => repo.outbox.pending(),
      (entries) => {
        // Only new or re-queued entries count: acks during a sync shrink the outbox.
        const now = new Set(entries.map((e) => `${e.key}@${e.queued_at}`));
        const added = seen !== undefined && [...now].some((key) => !seen!.has(key));
        seen = now;
        if (added) pushSoon.start();
      },
    );
    const stopRemote = remote.watch?.(() => pullSoon.start());
    // Putting the phone away right after a change: send it now, while the page can still run.
    const onHide = () => {
      if (document.visibilityState === 'hidden') pushSoon.flush();
    };
    document.addEventListener('visibilitychange', onHide);

    return () => {
      cancelled = true;
      stopOutbox();
      stopRemote?.();
      document.removeEventListener('visibilitychange', onHide);
      pushSoon.cancel();
      pullSoon.cancel();
      loop.stop();
      if (loopRef.current === loop) loopRef.current = null;
    };
  }, [getRepo, remote, userId]);

  if (!remote || !userId) return { status: SYNC_OFF, syncNow };
  return {
    status: status?.userId === userId ? status.status : { state: 'syncing' },
    syncNow,
  };
}

/**
 * Runs `fn` `delayMs` after `start()`. A `start()` while waiting either
 * restarts the wait (`restart`, a debounce) or is ignored (`keep`, a throttle).
 */
function delayed(fn: () => void, delayMs: number, again: 'restart' | 'keep') {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cancel = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  };
  return {
    start() {
      if (timer !== undefined && again === 'keep') return;
      cancel();
      timer = setTimeout(() => {
        timer = undefined;
        fn();
      }, delayMs);
    },
    /** Runs `fn` now if it is waiting. */
    flush() {
      if (timer === undefined) return;
      cancel();
      fn();
    },
    cancel,
  };
}
