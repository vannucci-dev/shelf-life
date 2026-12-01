import { useSyncExternalStore } from 'react';

/**
 * The batch tray (Req 9.6): every code scanned in a row, waiting to be turned
 * into drafts. It lives outside React so the scanner and the review step
 * (barcode lookup, task 11) share it, and in sessionStorage so a reload or a
 * trip to another view doesn't lose a half-finished batch.
 */
export interface TrayEntry {
  /** Normalised GTIN, see `normaliseBarcode`. */
  code: string;
  /** How many times it was scanned, e.g. two tins of the same beans. */
  count: number;
  /** ISO timestamp of the first scan, which orders the tray. */
  scannedAt: string;
  /** Whether it came from the camera or was typed in. */
  source: 'camera' | 'typed';
}

const STORAGE_KEY = 'shelf-life:scan-tray';

type Listener = () => void;
const listeners = new Set<Listener>();

function load(): readonly TrayEntry[] {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? (parsed as TrayEntry[]) : [];
  } catch {
    return [];
  }
}

let entries: readonly TrayEntry[] = load();

function set(next: readonly TrayEntry[]) {
  entries = next;
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Private mode or a full quota: the tray still works for this page.
  }
  listeners.forEach((l) => l());
}

export const batchTray = {
  get: (): readonly TrayEntry[] => entries,

  /** Adds a scan. A code already in the tray has its count raised instead. */
  add(code: string, source: TrayEntry['source'], now = new Date()) {
    const existing = entries.find((e) => e.code === code);
    set(
      existing
        ? entries.map((e) => (e.code === code ? { ...e, count: e.count + 1 } : e))
        : [...entries, { code, count: 1, scannedAt: now.toISOString(), source }],
    );
  },

  /** Sets a code's count. Zero or less removes it. */
  setCount(code: string, count: number) {
    set(
      count <= 0
        ? entries.filter((e) => e.code !== code)
        : entries.map((e) => (e.code === code ? { ...e, count } : e)),
    );
  },

  remove(code: string) {
    set(entries.filter((e) => e.code !== code));
  },

  clear() {
    set([]);
  },

  subscribe(listener: Listener) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};

/** The tray's entries, re-rendering on every change. */
export function useBatchTray(): readonly TrayEntry[] {
  return useSyncExternalStore(batchTray.subscribe, batchTray.get, batchTray.get);
}
