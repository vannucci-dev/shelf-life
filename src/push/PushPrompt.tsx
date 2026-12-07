import { useEffect, useState } from 'react';
import { useAuthService, useAuthState } from '../auth/authContext';
import { useRepository } from '../inventory/repositoryContext';
import { INSTALL_GUIDANCE } from './messages';
import { usePush } from './pushContext';
import { enablePush } from './pushService';

export const PROMPT_DISMISSED_KEY = 'shelf-life:push-prompt-dismissed';

function dismissedBefore(): boolean {
  try {
    return localStorage.getItem(PROMPT_DISMISSED_KEY) !== null;
  } catch {
    return false;
  }
}

function rememberDismissed() {
  try {
    localStorage.setItem(PROMPT_DISMISSED_KEY, new Date().toISOString());
  } catch {
    // Private mode: the card just comes back next time.
  }
}

/**
 * Offers daily reminders once there is something to be reminded about
 * (task 14): after the first item is added, never on first launch. The
 * browser's permission prompt only appears when the user taps "Turn on",
 * which iOS requires. On iPhone Safari it explains Add to Home Screen instead.
 * Settings › Notifications stays available after "Not now".
 */
export function PushPrompt() {
  const { device, remote } = usePush();
  const repo = useRepository();
  const auth = useAuthState(useAuthService());
  const [hasItems, setHasItems] = useState(false);
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [dismissed, setDismissed] = useState(dismissedBefore);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);

  const availability = device.availability();
  const relevant =
    remote !== null &&
    !dismissed &&
    (availability === 'needs_install' ||
      (availability === 'available' &&
        auth.status === 'signed_in' &&
        device.permission() === 'default'));

  useEffect(() => {
    if (!relevant) return;
    const stopItems = repo.items.watchActive((items) => setHasItems(items.length > 0));
    const stopSettings = repo.watch(
      () => repo.settings.get(),
      (s) => setEnabled(s.notifications_enabled),
    );
    return () => {
      stopItems();
      stopSettings();
    };
  }, [repo, relevant]);

  function dismiss() {
    rememberDismissed();
    setDismissed(true);
  }

  if (done) {
    return (
      <p className="push-prompt" role="status">
        Reminders are on. Change the time in Settings.
      </p>
    );
  }
  if (!relevant || !hasItems || enabled !== false) return null;

  if (availability === 'needs_install') {
    return (
      <aside className="push-prompt" aria-label="Reminders">
        <p>
          <strong>Want a reminder before food goes off?</strong> {INSTALL_GUIDANCE}
        </p>
        <div className="chip-row">
          <button type="button" className="button secondary" onClick={dismiss}>
            Got it
          </button>
        </div>
      </aside>
    );
  }

  function turnOn() {
    if (!remote) return;
    setBusy(true);
    setError('');
    // No await before this call: the permission prompt must come straight from the tap.
    void enablePush(device, remote).then(async (result) => {
      setBusy(false);
      if (result.status === 'enabled') {
        await repo.settings.update({ notifications_enabled: true });
        rememberDismissed();
        setDone(true);
      } else if (result.status === 'error') {
        setError(result.message);
      } else {
        dismiss();
      }
    });
  }

  return (
    <aside className="push-prompt" aria-label="Reminders">
      <p>
        <strong>Want a reminder before food goes off?</strong> Shelf Life can send one notification
        a day when something needs using up.
      </p>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <div className="chip-row">
        <button type="button" className="button" disabled={busy} onClick={turnOn}>
          Turn on
        </button>
        <button type="button" className="button secondary" disabled={busy} onClick={dismiss}>
          Not now
        </button>
      </div>
    </aside>
  );
}
