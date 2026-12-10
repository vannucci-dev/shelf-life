import { useEffect, useId, useState, type FormEvent } from 'react';
import { refreshMembers } from '../household/members';
import { useHousehold } from '../household/useHousehold';
import { Button, CloseIcon, CodeBoxes, LimeLogo, PeopleIcon, ScreenHeader, Skeleton } from '../ui';
import { useAuthService, useAuthState } from './authContext';

type Step = { name: 'start' } | { name: 'code'; email: string };

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

interface Props {
  /** Where to go once signed in and named: an invite, or the screen that sent them here. */
  next: string;
  /** Leaves without signing in. */
  onClose(): void;
  onDone(next: string): void;
}

/**
 * Sign in (SignIn, SignInCode and DisplayName boards; Req 7.3, 12.1, 12.2):
 * Continue with Google, or a 6-digit code by email; then "What should we call
 * you?" (Req 11.14), then on to `next`. Google brings the person back to this
 * page, `next` included, so they land on the name step.
 */
export function SignInScreen({ next, onClose, onDone }: Props) {
  const auth = useAuthService();
  const state = useAuthState(auth);
  const [step, setStep] = useState<Step>({ name: 'start' });
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sentAgain, setSentAgain] = useState(false);
  const [google, setGoogle] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const ids = { email: useId(), code: useId(), error: useId() };
  const invited = next.startsWith('/join/');

  // Offer Google once the provider is on, and explain a failed return from it (task 19).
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

  if (state.status === 'unavailable' || !auth) {
    return (
      <>
        <ScreenHeader id="sign-in-heading" title="Sign in" onClose={onClose} />
        <p className="lead">
          Sign-in isn’t set up in this version of the app. Everything is kept on this phone.
        </p>
      </>
    );
  }
  if (state.status === 'loading') return <Skeleton rows={2} />;
  if (state.status === 'signed_in') return <NameStep next={next} onDone={onDone} />;

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  function continueWithGoogle() {
    setError('');
    setLeaving(true);
    // The page navigates away and comes back here, `?next=` and all.
    auth!
      .signInWithGoogle(window.location.pathname + window.location.search)
      .catch((e: unknown) => {
        setLeaving(false);
        setError(e instanceof Error ? e.message : 'Something went wrong. Please try again.');
      });
  }

  function sendEmail(e: FormEvent) {
    e.preventDefault();
    const address = email.trim();
    if (!EMAIL_PATTERN.test(address)) {
      setError('Enter a valid email address.');
      return;
    }
    void run(async () => {
      await auth!.sendSignInEmail(address);
      setCode('');
      setSentAgain(false);
      setStep({ name: 'code', email: address });
    });
  }

  function verify(e: FormEvent) {
    e.preventDefault();
    if (step.name !== 'code') return;
    if (!/^\d{6}$/.test(code)) {
      setError('Enter the 6-digit code from the email.');
      return;
    }
    void run(async () => {
      await auth!.verifyCode(step.email, code);
    });
  }

  const errorLine = error && (
    <p className="form-error" role="alert" id={ids.error}>
      {error}
    </p>
  );

  if (step.name === 'code') {
    const back = () => {
      setError('');
      setStep({ name: 'start' });
    };
    return (
      <>
        <ScreenHeader
          id="sign-in-heading"
          title="Check your email"
          caption={false}
          onClose={back}
          closeLabel="Back"
        />
        <form className="settings" onSubmit={verify} noValidate>
          {auth.emailHasCode ? (
            <>
              <p className="lead">
                We sent a 6-digit code to <strong>{step.email}</strong>. It works for an hour.
              </p>
              <div className="form-field">
                <label className="form-label" htmlFor={ids.code}>
                  Code
                </label>
                <CodeBoxes
                  id={ids.code}
                  kind="digits"
                  value={code}
                  onChange={(v) => {
                    setError('');
                    setCode(v);
                  }}
                  invalid={Boolean(error)}
                  describedBy={error ? ids.error : undefined}
                  autoFocus
                />
                {errorLine}
              </div>
              <Button type="submit" block className="tall" disabled={busy}>
                {busy ? 'Checking…' : 'Sign in'}
              </Button>
            </>
          ) : (
            <>
              <p className="lead">
                We sent a link to <strong>{step.email}</strong>. Open it on this phone to finish
                signing in.
              </p>
              {errorLine}
            </>
          )}
          <div className="button-pair">
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await auth.sendSignInEmail(step.email);
                  setCode('');
                  setSentAgain(true);
                })
              }
            >
              Send a new code
            </Button>
            <Button variant="secondary" disabled={busy} onClick={back}>
              Different email
            </Button>
          </div>
          <p className="footnote" role="status">
            {sentAgain ? 'A new code is on its way.' : 'Didn’t get it? Check your spam folder.'}
          </p>
        </form>
      </>
    );
  }

  return (
    <>
      <div className="sign-in-top">
        {invited ? (
          <p className="invite-banner">
            <PeopleIcon size={18} />
            <span>
              <strong>You’ve been invited to a household.</strong> Sign in and you’ll go straight
              there.
            </span>
          </p>
        ) : (
          <span />
        )}
        <button type="button" className="round-button" aria-label="Close" onClick={onClose}>
          <CloseIcon />
        </button>
      </div>
      <form className="sign-in" onSubmit={sendEmail} noValidate>
        <div className="sign-in-brand">
          <LimeLogo size={56} />
          <h1 id="sign-in-heading">Shelf Life</h1>
          <p>Know what’s in your kitchen and use it before it goes off.</p>
        </div>
        {google && (
          <>
            <Button
              variant="secondary"
              block
              className="google-button"
              disabled={busy || leaving}
              onClick={continueWithGoogle}
            >
              <span className="google-g" aria-hidden="true">
                G
              </span>
              {leaving ? 'Opening Google…' : 'Continue with Google'}
            </Button>
            <div className="or-line" aria-hidden="true">
              or
            </div>
          </>
        )}
        <div className="form-field">
          <label className="form-label" htmlFor={ids.email}>
            Email
          </label>
          <input
            id={ids.email}
            className="text-input"
            type="email"
            autoComplete="email"
            inputMode="email"
            placeholder="you@example.com"
            value={email}
            aria-invalid={Boolean(error) || undefined}
            aria-describedby={error ? ids.error : undefined}
            onChange={(e) => setEmail(e.target.value)}
          />
        </div>
        {errorLine}
        <Button type="submit" block className="tall" disabled={busy || leaving}>
          {busy ? 'Sending…' : auth.emailHasCode ? 'Email me a code' : 'Email me a link'}
        </Button>
      </form>
    </>
  );
}

/**
 * "What should we call you?" (DisplayName board, Req 11.14), straight after
 * signing in: the name the household sees, filled in from Google or the email.
 */
function NameStep({ next, onDone }: { next: string; onDone(next: string): void }) {
  const { auth, remote, household, error: loadError } = useHousehold();
  const me = household?.members.find((m) => m.is_me);
  const [name, setName] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const id = useId();
  const userId = auth.status === 'signed_in' ? auth.user.id : '';
  // Without households there is nothing to name: carry on.
  const skip = !remote || Boolean(loadError);

  useEffect(() => {
    if (skip) onDone(next);
  }, [skip, next, onDone]);

  if (skip) return null;
  const shown = name ?? me?.name ?? '';

  function submit(e: FormEvent) {
    e.preventDefault();
    const typed = shown.trim().replace(/\s+/g, ' ');
    if (typed.length > 40) {
      setError('Use a name of up to 40 characters.');
      return;
    }
    if (!remote || typed === me?.name) {
      onDone(next);
      return;
    }
    setBusy(true);
    setError('');
    remote.setDisplayName(typed).then(
      () => {
        void refreshMembers(remote, userId);
        onDone(next);
      },
      (err: unknown) => {
        setBusy(false);
        setError(err instanceof Error ? err.message : 'Could not save your name.');
      },
    );
  }

  return (
    <>
      <ScreenHeader id="sign-in-heading" title="What should we call you?" caption={false} />
      <form className="settings" onSubmit={submit} noValidate>
        <p className="lead">
          Your household sees this on the food you add, like “Added by {shown.trim() || 'Alex'}”.
        </p>
        <div className="form-field">
          <label className="form-label" htmlFor={id}>
            Your name
          </label>
          <input
            id={id}
            className="text-input"
            type="text"
            autoComplete="nickname"
            maxLength={40}
            disabled={!household}
            value={shown}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <Button type="submit" block className="tall" disabled={busy || !household}>
          Continue
        </Button>
        <p className="footnote">
          Signed in with Google? We fill this in from your Google name. You can change it any time
          in Settings › Account.
        </p>
      </form>
    </>
  );
}
