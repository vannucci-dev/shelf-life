/**
 * When to sync (task 9): on start, when the window regains focus or the app
 * becomes visible again, when the connection comes back, and every 60 s while
 * the app is in the foreground. Runs never overlap: a request during a run
 * queues one more run after it.
 */

export interface SyncLoopOptions {
  /** One sync run. Should handle its own errors; a rejection is logged and ignored. */
  run: () => Promise<unknown>;
  intervalMs?: number;
  win?: Window;
  doc?: Document;
}

export interface SyncLoop {
  /** Asks for a sync now (or right after the current one). Ignored while offline. */
  request(): void;
  stop(): void;
}

export const SYNC_INTERVAL_MS = 60_000;

export function startSyncLoop({
  run,
  intervalMs = SYNC_INTERVAL_MS,
  win = window,
  doc = document,
}: SyncLoopOptions): SyncLoop {
  let stopped = false;
  let running = false;
  let again = false;

  const online = () => win.navigator.onLine !== false;
  const visible = () => doc.visibilityState !== 'hidden';

  async function loop() {
    running = true;
    try {
      do {
        again = false;
        try {
          await run();
        } catch (error) {
          console.error('Sync failed', error);
        }
      } while (again && !stopped && online());
    } finally {
      running = false;
    }
  }

  function request() {
    if (stopped || !online()) return;
    if (running) again = true;
    else void loop();
  }

  const onVisibility = () => {
    if (visible()) request();
  };
  win.addEventListener('focus', request);
  win.addEventListener('online', request);
  doc.addEventListener('visibilitychange', onVisibility);
  const timer = win.setInterval(() => {
    if (visible()) request();
  }, intervalMs);

  request();

  return {
    request,
    stop() {
      stopped = true;
      win.removeEventListener('focus', request);
      win.removeEventListener('online', request);
      doc.removeEventListener('visibilitychange', onVisibility);
      win.clearInterval(timer);
    },
  };
}
