import { useEffect, useId, useState, type FormEvent } from 'react';
import { useAuthService, useAuthState } from '../auth/authContext';
import { useRepository } from '../inventory/repositoryContext';
import { useSyncStatus, type SyncStatus } from '../sync/syncStatus';

type Step = { name: 'idle' } | { name: 'sent'; email: string } | { name: 'confirm_delete' };

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Account settings (task 8): passwordless sign-in by email (Req 7.3), Google
 * sign-in (task 19, Req 12) and account deletion (Req 8.3). Sign-in is optional; the app works fully on
 * one device without it.
 */
export function AccountSection() {
  const auth = useAuthService();
  const state = useAuthState(auth);
  const repo = useRepository();
  const syncStatus = useSyncStatus();
  const [step, setStep] = useState<Step>({ name: 'idle' });
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [google, setGoogle] = useState(false);
  const [leavingForGoogle, setLeavingForGoogle] = useState(false);
  const ids = { email: useId(), code: useId(), help: useId() };

  // Task 19: offer Google once the provider is switched on, and explain a failed return from it.
  useEffect(() => {
    if (!auth) return;
    let cancelled = false;
    auth.googleAvailable().then(
      (on) => !cancelled && setGoogle(on),
      () => {},
    );
    auth.redirectError().then(
      (message) => !cancelled && message && setError(message),
      () => {},
    );
    return () => {
      cancelled = true;
    };
  }, [auth]);

  function continueWithGoogle() {
    if (!auth) return;
    setError('');
    setNotice('');
    setLeavingForGoogle(true);
    // The page navigates away; it only comes back here if something went wrong.
    auth.signInWithGoogle(window.location.pathname).catch((e: unknown) => {
      setLeavingForGoogle(false);
      setError(e instanceof Error ? e.message : 'Something went wrong. Please try again.');
    });
  }

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  function sendEmail(e: FormEvent) {
    e.preventDefault();
    if (!auth) return;
    const address = email.trim();
    if (!EMAIL_PATTERN.test(address)) {
      setError('Enter a valid email address.');
      return;
    }
    void run(async () => {
      await auth.sendSignInEmail(address);
      setCode('');
      setStep({ name: 'sent', email: address });
    });
  }

  function verify(e: FormEvent) {
    e.preventDefault();
    if (!auth || step.name !== 'sent') return;
    if (!/^\d{6}$/.test(code.trim())) {
      setError('Enter the 6-digit code from the email.');
      return;
    }
    void run(async () => {
      await auth.verifyCode(step.email, code);
      setStep({ name: 'idle' });
    });
  }

  if (state.status === 'unavailable') {
    return (
      <section className="settings-section" aria-labelledby="settings-account">
        <h3 id="settings-account">Account</h3>
        <p className="muted">
          Sign-in isn’t set up in this version of the app. Everything is saved on this device.
        </p>
      </section>
    );
  }

  return (
    <section className="settings-section" aria-labelledby="settings-account">
      <h3 id="settings-account">Account</h3>

      {state.status === 'loading' && <p className="muted">Checking sign-in…</p>}

      {state.status === 'signed_out' && step.name !== 'sent' && (
        <form className="account-form" onSubmit={sendEmail} noValidate>
          <p className="muted" id={ids.help}>
            {google
              ? 'Sign in to keep your inventory in sync across your devices. Use your Google account, or we’ll email you a sign-in link; there’s no password.'
              : 'Sign in to keep your inventory in sync across your devices. We’ll email you a sign-in link; there’s no password.'}
          </p>
          {google && (
            <div className="chip-row">
              <button
                type="button"
                className="button"
                disabled={busy || leavingForGoogle}
                onClick={continueWithGoogle}
              >
                {leavingForGoogle ? 'Opening Google…' : 'Continue with Google'}
              </button>
            </div>
          )}
          <div className="field">
            <label htmlFor={ids.email}>Email</label>
            <input
              id={ids.email}
              type="email"
              autoComplete="email"
              inputMode="email"
              value={email}
              aria-describedby={ids.help}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
          <div className="chip-row">
            <button
              type="submit"
              className={google ? 'button secondary' : 'button'}
              disabled={busy || leavingForGoogle}
            >
              {busy ? 'Sending…' : 'Email me a sign-in link'}
            </button>
          </div>
        </form>
      )}

      {state.status === 'signed_out' && step.name === 'sent' && !auth?.emailHasCode && (
        <div className="account-form">
          <p>
            We sent an email to <strong>{step.email}</strong>. Open the link in it on this device to
            finish signing in. It can take a minute to arrive; check your spam folder too.
          </p>
          <div className="chip-row">
            <button
              type="button"
              className="button secondary"
              disabled={busy}
              onClick={() => {
                setError('');
                setStep({ name: 'idle' });
              }}
            >
              Use a different email
            </button>
          </div>
        </div>
      )}

      {state.status === 'signed_out' && step.name === 'sent' && auth?.emailHasCode && (
        <form className="account-form" onSubmit={verify} noValidate>
          <p>
            We sent an email to <strong>{step.email}</strong>. Tap the link in it, or type the
            6-digit code here. If you added Shelf Life to your home screen, use the code.
          </p>
          <div className="field">
            <label htmlFor={ids.code}>Code from the email</label>
            <input
              id={ids.code}
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
            />
          </div>
          <div className="chip-row">
            <button type="submit" className="button" disabled={busy}>
              {busy ? 'Checking…' : 'Sign in'}
            </button>
            <button
              type="button"
              className="button secondary"
              disabled={busy}
              onClick={() => {
                setError('');
                setStep({ name: 'idle' });
              }}
            >
              Use a different email
            </button>
          </div>
        </form>
      )}

      {state.status === 'signed_in' && (
        <>
          <p>
            Signed in as <strong>{state.user.email}</strong>.
          </p>
          <SyncStatusLine status={syncStatus} />
          {step.name === 'confirm_delete' ? (
            <div className="account-danger" role="group" aria-labelledby="delete-warning">
              <p id="delete-warning">
                Delete your account? This permanently removes your account, everything synced to it,
                any stored photos, and all items on this device. It can’t be undone. Export your
                data first if you want a copy.
              </p>
              <div className="chip-row">
                <button
                  type="button"
                  className="button danger"
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      await auth!.deleteAccount();
                      await repo.clearAll();
                      setStep({ name: 'idle' });
                      setNotice('Your account and data have been deleted.');
                    })
                  }
                >
                  {busy ? 'Deleting…' : 'Yes, delete everything'}
                </button>
                <button
                  type="button"
                  className="button secondary"
                  disabled={busy}
                  onClick={() => setStep({ name: 'idle' })}
                >
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <div className="chip-row">
              <button
                type="button"
                className="button secondary"
                disabled={busy}
                onClick={() => void run(() => auth!.signOut())}
              >
                Sign out
              </button>
              <button
                type="button"
                className="button danger"
                disabled={busy}
                onClick={() => {
                  setError('');
                  setStep({ name: 'confirm_delete' });
                }}
              >
                Delete account…
              </button>
            </div>
          )}
        </>
      )}

      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
    </section>
  );
}

const timeFormat = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' });

/** Req 7.3: shows that this device is syncing, and when it last did. */
function SyncStatusLine({ status }: { status: SyncStatus }) {
  if (status.state === 'off') return null;
  const last = status.lastSyncedAt
    ? `Synced with your other devices at ${timeFormat.format(status.lastSyncedAt)}.`
    : '';
  if (status.state === 'error') {
    return (
      <p className="form-error" role="status">
        Couldn’t sync just now ({status.message}). It will try again shortly. {last}
      </p>
    );
  }
  return (
    <p className="muted" role="status">
      {last || 'Syncing…'}
    </p>
  );
}
