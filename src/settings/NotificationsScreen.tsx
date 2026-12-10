import { useEffect, useId, useState, type ReactNode } from 'react';
import { useAuthService, useAuthState } from '../auth/authContext';
import { usePush } from '../push/pushContext';
import { disablePush, enablePush } from '../push/pushService';
import { BellIcon, Button, HomeIcon } from '../ui';
import { Footnote, NoticeCard, SwitchRow } from './parts';
import { soonValue } from './values';
import { useSettings } from './useSettings';

const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * Settings → Notifications (Req 5.2; NotificationsBlocked and
 * NotificationsIphone boards): the daily reminder on this device and its time,
 * or what to do first when reminders can't work here yet.
 */
export function NotificationsScreen({ onSignIn }: { onSignIn(): void }) {
  const { device, remote } = usePush();
  const auth = useAuthState(useAuthService());
  const { settings, save, status } = useSettings();
  const [subscribed, setSubscribed] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [timeText, setTimeText] = useState<string | null>(null);
  // Read again after "I've turned them on".
  const [permission, setPermission] = useState(() => device.permission());
  const ids = { time: useId(), note: useId() };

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

  if (!settings) return null;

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
        await save({ notifications_enabled: false });
        return;
      }
      const result = await enablePush(device, remote);
      setPermission(device.permission());
      if (result.status === 'enabled') {
        setSubscribed(true);
        await save({ notifications_enabled: true });
        setMessage('Reminders are on for this phone.');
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

  const blocked = permission === 'denied';
  const on = settings.notifications_enabled && subscribed === true;
  const time = timeText ?? settings.digest_time;
  const timeInvalid = !TIME_PATTERN.test(time);

  // What stops reminders here, if anything: shown above a greyed-out list.
  let problem: ReactNode = null;
  if (!remote) {
    problem = (
      <NoticeCard icon={<BellIcon />} title="Reminders need the online app">
        This copy of Shelf Life has no server to send them from.
      </NoticeCard>
    );
  } else if (availability === 'needs_install') {
    problem = (
      <NoticeCard icon={<HomeIcon size={20} />} title="Add Shelf Life to your Home Screen">
        On iPhone, reminders only work from the Home Screen app. In Safari tap Share, then Add to
        Home Screen, and open it from there.
      </NoticeCard>
    );
  } else if (availability === 'unsupported') {
    problem = (
      <NoticeCard icon={<BellIcon />} title="This browser can’t show notifications">
        Open Shelf Life in Chrome, Edge, Firefox or Safari to get reminders.
      </NoticeCard>
    );
  } else if (!signedIn) {
    problem = (
      <NoticeCard
        icon={<BellIcon />}
        title="Sign in for reminders"
        action={
          <Button variant="secondary" className="small" onClick={onSignIn}>
            Sign in
          </Button>
        }
      >
        Reminders come from the server, so it needs to know who you are.
      </NoticeCard>
    );
  } else if (blocked && !on) {
    problem = (
      <NoticeCard
        icon={<BellIcon />}
        tone="danger"
        title="Notifications are blocked"
        action={
          <Button
            variant="secondary"
            className="small"
            disabled={busy}
            onClick={() => {
              const now = device.permission();
              setPermission(now);
              if (now === 'denied') {
                setError(
                  'They’re still blocked. Allow notifications for Shelf Life, then try again.',
                );
              } else toggle(true);
            }}
          >
            I’ve turned them on
          </Button>
        }
      >
        You said no earlier. Turn them on in your browser’s site settings for Shelf Life, then come
        back.
      </NoticeCard>
    );
  }
  const off = problem !== null;

  return (
    <div className="settings">
      {problem}

      <div className={off ? 'group-card disabled' : 'group-card'}>
        <SwitchRow
          label="Daily reminder"
          sub="What to use up today"
          checked={on}
          disabled={off || busy || subscribed === null}
          onChange={toggle}
        />
        <div className="list-row static">
          <span className="list-row-text">
            <label className="list-row-label" htmlFor={ids.time}>
              Time
            </label>
            <span className="list-row-sub">Every day</span>
          </span>
          <input
            id={ids.time}
            className="time-input"
            type="time"
            step={900}
            value={time}
            disabled={off}
            aria-invalid={timeInvalid || undefined}
            aria-describedby={ids.note}
            onChange={(e) => {
              setTimeText(e.target.value);
              if (TIME_PATTERN.test(e.target.value) && e.target.value !== settings.digest_time) {
                void save({ digest_time: e.target.value });
              }
            }}
            onBlur={() => setTimeText(null)}
          />
        </div>
      </div>

      {!off && settings.notifications_enabled && subscribed === false && (
        <Footnote>
          Reminders are on for your account but not on this phone yet. Switch them on to get them
          here too.
        </Footnote>
      )}

      <Footnote id={ids.note}>
        Only sent when something is due within your use soon window (
        {soonValue(settings.expiring_soon_days).toLowerCase()}).
      </Footnote>

      {on && (
        <Button variant="secondary" block disabled={busy} onClick={sendTest}>
          Send a test notification
        </Button>
      )}

      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <p role="status" className={message ? 'footnote' : 'visually-hidden'}>
        {message || status}
      </p>
    </div>
  );
}
