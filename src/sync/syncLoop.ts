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
  /**
   * Asks for a sync now (or right after the current one). Ignored while
   * offline. Resolves once a run that started after the request has finished,
   * whether it worked or not (immediately when ignored).
   */
  request(): Promise<void>;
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
  let waiting: (() => void)[] = [];

  const online = () => win.navigator.onLine !== false;
  const visible = () => doc.visibilityState !== 'hidden';

  async function loop() {
    running = true;
    try {
      do {
        again = false;
        const done = waiting;
        waiting = [];
        try {
          await run();
        } catch (error) {
          console.error('Sync failed', error);
        }
        done.forEach((resolve) => resolve());
      } while (again && !stopped && online());
    } finally {
      running = false;
      // Requests left over when the loop stopped (offline, or stopped) give up.
      const left = waiting;
      waiting = [];
      left.forEach((resolve) => resolve());
    }
  }

  function request(): Promise<void> {
    if (stopped || !online()) return Promise.resolve();
    const finished = new Promise<void>((resolve) => waiting.push(resolve));
    if (running) again = true;
    else void loop();
    return finished;
  }

  const onVisibility = () => {
    if (visible()) void request();
  };
  const onEvent = () => void request();
  win.addEventListener('focus', onEvent);
  win.addEventListener('online', onEvent);
  doc.addEventListener('visibilitychange', onVisibility);
  const timer = win.setInterval(() => {
    if (visible()) void request();
  }, intervalMs);

  void request();

  return {
    request,
    stop() {
      stopped = true;
      win.removeEventListener('focus', onEvent);
      win.removeEventListener('online', onEvent);
      doc.removeEventListener('visibilitychange', onVisibility);
      win.clearInterval(timer);
    },
  };
}
