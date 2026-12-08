import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startSyncLoop, SYNC_INTERVAL_MS, type SyncLoop } from './syncLoop';

function setOnline(value: boolean) {
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => value });
}

function setVisibility(value: DocumentVisibilityState) {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => value });
}

describe('sync loop', () => {
  let loop: SyncLoop | undefined;
  const run = vi.fn(async () => {});

  beforeEach(() => {
    vi.useFakeTimers();
    run.mockReset();
    run.mockImplementation(async () => {});
    setOnline(true);
    setVisibility('visible');
  });

  afterEach(() => {
    loop?.stop();
    vi.useRealTimers();
    // Drop the overrides so the jsdom defaults show through again.
    Reflect.deleteProperty(navigator, 'onLine');
    Reflect.deleteProperty(document, 'visibilityState');
  });

  it('syncs on start', async () => {
    loop = startSyncLoop({ run });
    await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(1));
  });

  it('syncs on window focus and when the app becomes visible again', async () => {
    loop = startSyncLoop({ run });
    await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(1));

    window.dispatchEvent(new Event('focus'));
    await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(2));

    setVisibility('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    setVisibility('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(3));
  });

  it('waits while offline and syncs when the connection comes back', async () => {
    setOnline(false);
    loop = startSyncLoop({ run });
    window.dispatchEvent(new Event('focus'));
    await vi.advanceTimersByTimeAsync(SYNC_INTERVAL_MS);
    expect(run).not.toHaveBeenCalled();

    setOnline(true);
    window.dispatchEvent(new Event('online'));
    await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(1));
  });

  it('syncs every 60 seconds while the app is in the foreground', async () => {
    loop = startSyncLoop({ run });
    await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(1));

    await vi.advanceTimersByTimeAsync(SYNC_INTERVAL_MS);
    expect(run).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(SYNC_INTERVAL_MS);
    expect(run).toHaveBeenCalledTimes(3);

    setVisibility('hidden');
    await vi.advanceTimersByTimeAsync(SYNC_INTERVAL_MS * 3);
    expect(run).toHaveBeenCalledTimes(3);
  });

  it('never runs two syncs at once, and runs once more if asked during a sync', async () => {
    let finish: () => void = () => {};
    run.mockImplementation(() => new Promise<void>((resolve) => (finish = resolve)));
    loop = startSyncLoop({ run });
    expect(run).toHaveBeenCalledTimes(1);

    window.dispatchEvent(new Event('focus'));
    window.dispatchEvent(new Event('online'));
    loop.request();
    expect(run).toHaveBeenCalledTimes(1);

    finish();
    await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(2));
    finish();
    await vi.advanceTimersByTimeAsync(0);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('keeps going after a failed run', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    run.mockRejectedValueOnce(new Error('boom'));
    loop = startSyncLoop({ run });
    await vi.waitFor(() => expect(error).toHaveBeenCalled());
    window.dispatchEvent(new Event('focus'));
    await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(2));
    error.mockRestore();
  });

  it('stops listening when stopped', async () => {
    loop = startSyncLoop({ run });
    await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(1));
    loop.stop();
    window.dispatchEvent(new Event('focus'));
    await vi.advanceTimersByTimeAsync(SYNC_INTERVAL_MS * 2);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('resolves a request once a run that started after it has finished', async () => {
    let finishFirst!: () => void;
    run.mockImplementationOnce(() => new Promise<void>((resolve) => (finishFirst = resolve)));
    loop = startSyncLoop({ run });
    await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(1));

    // Asked during the first run: it waits for the run after it.
    let done = false;
    const asked = loop.request().then(() => (done = true));
    finishFirst();
    await asked;
    expect(done).toBe(true);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('resolves a request straight away while offline', async () => {
    setOnline(false);
    loop = startSyncLoop({ run });
    await loop.request();
    expect(run).not.toHaveBeenCalled();
  });
});
