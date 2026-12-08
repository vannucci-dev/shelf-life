import { createContext, useContext } from 'react';

/** What the sync engine is doing, for display. */
export type SyncStatus =
  /** No backend in this build, or nobody is signed in: everything stays on this device. */
  | { state: 'off' }
  | { state: 'syncing'; lastSyncedAt?: Date }
  | { state: 'synced'; lastSyncedAt: Date }
  | { state: 'error'; message: string; lastSyncedAt?: Date };

export const SYNC_OFF: SyncStatus = { state: 'off' };

export const SyncStatusContext = createContext<SyncStatus>(SYNC_OFF);

export function useSyncStatus(): SyncStatus {
  return useContext(SyncStatusContext);
}

/**
 * Runs a sync now and resolves when it has finished (worked or not). Resolves
 * straight away when nobody is signed in or the device is offline. Used to
 * push pending changes before joining a household and to pull the new one
 * after (task 22).
 */
export type SyncNow = () => Promise<void>;

export const SyncNowContext = createContext<SyncNow>(() => Promise.resolve());

export function useSyncNow(): SyncNow {
  return useContext(SyncNowContext);
}
