import { useEffect, useId, useState, type ReactNode } from 'react';
import { useAuthService, useAuthState } from '../auth/authContext';
import type { Settings } from '../domain';
import { BLOCKED_GUIDANCE, INSTALL_GUIDANCE, UNSUPPORTED_GUIDANCE } from '../push/messages';
import { usePush } from '../push/pushContext';
import { disablePush, enablePush } from '../push/pushService';

const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

interface Props {
  settings: Settings;
  onSave(patch: Partial<Settings>): Promise<void>;
}

/**
 * Daily reminder settings (task 14, Req 5.2): turn notifications on or off for
 * this device and pick the time. Also explains what to do when push can't
 * work here, such as Safari on an iPhone before the app is on the Home Screen.
 */
export function NotificationsSection({ settings, onSave }: Props) {
  const { device, remote } = usePush();
  const auth = useAuthState(useAuthService());
  const [subscribed, setSubscribed] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [timeText, setTimeText] = useState(settings.digest_time);
  const ids = { time: useId(), help: useId() };

  const availability = device.availability();
  const signedIn = auth.status === 'signed_in';

  useEffect(() => {
    if (availability !== 'available' || !signedIn) return;
    let cancelled = false;
    device.current().then(
      (sub) => !cancelled && setSubscribed(sub !== null),
      () => !cancelled && setSubscribed(false),
    );
    return () => {
      cancelled = true;
    };
  }, [device, availability, signedIn]);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  function toggle(on: boolean) {
    if (!remote) return;
    void run(async () => {
      if (!on) {
        await disablePush(device, remote);
        setSubscribed(false);
        await onSave({ notifications_enabled: false });
        return;
      }
      const result = await enablePush(device, remote);
      if (result.status === 'enabled') {
        setSubscribed(true);
        await onSave({ notifications_enabled: true });
        setMessage('Reminders are on for this device.');
      } else if (result.status === 'denied') {
        setError(BLOCKED_GUIDANCE);
      } else if (result.status === 'error') {
        setError(result.message);
      }
    });
  }

  function sendTest() {
    if (!remote) return;
    void run(async () => {
      const { sent } = await remote.sendTest();
      setMessage(
        sent > 0
          ? 'Test sent. It should arrive in a few seconds.'
          : 'No device answered. Try turning reminders off and on again.',
      );
    });
  }

  let body: ReactNode;
  if (!remote) {
    body = <p className="muted">Reminders need the online version of Shelf Life.</p>;
  } else if (availability === 'needs_install') {
    body = <p className="muted">{INSTALL_GUIDANCE}</p>;
  } else if (availability === 'unsupported') {
    body = <p className="muted">{UNSUPPORTED_GUIDANCE}</p>;
  } else if (!signedIn) {
    body = <p className="muted">Sign in under Account to get reminders on this device.</p>;
  } else {
    const on = settings.notifications_enabled && subscribed === true;
    const blocked = device.permission() === 'denied';
    const timeInvalid = !TIME_PATTERN.test(timeText);
    body = (
      <>
        <label className="check">
          <input
            type="checkbox"
            role="switch"
            checked={on}
            disabled={busy || subscribed === null || (blocked && !on)}
            onChange={(e) => toggle(e.target.checked)}
          />
          Daily reminder on this device
        </label>
        {blocked && !on && <p className="muted">{BLOCKED_GUIDANCE}</p>}
        {settings.notifications_enabled && subscribed === false && !blocked && (
          <p className="muted">
            Reminders are on for your account but not on this device yet. Switch them on to get them
            here too.
          </p>
        )}
        <div className="field">
          <label htmlFor={ids.time}>Reminder time</label>
          <input
            id={ids.time}
            type="time"
            step={900}
            value={timeText}
            aria-invalid={timeInvalid || undefined}
            aria-describedby={ids.help}
            onChange={(e) => {
              setTimeText(e.target.value);
              if (TIME_PATTERN.test(e.target.value) && e.target.value !== settings.digest_time) {
                void onSave({ digest_time: e.target.value });
              }
            }}
            onBlur={() => {
              if (!TIME_PATTERN.test(timeText)) setTimeText(settings.digest_time);
            }}
          />
          <span id={ids.help} className="muted">
            One notification a day, only when something needs using up.
          </span>
        </div>
        {on && (
          <div className="chip-row">
            <button type="button" className="button secondary" disabled={busy} onClick={sendTest}>
              Send a test notification
            </button>
          </div>
        )}
      </>
    );
  }

  return (
    <section className="settings-section" aria-labelledby="settings-notifications">
      <h3 id="settings-notifications">Notifications</h3>
      {body}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {message && <p role="status">{message}</p>}
    </section>
  );
}
