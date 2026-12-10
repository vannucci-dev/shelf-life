import { useId, useState, type FormEvent } from 'react';
import { useAuthService } from '../auth/authContext';
import { formatShortDate, toLocalIsoDate } from '../domain';
import { refreshMembers } from '../household/members';
import { nextOwner, useHousehold } from '../household/useHousehold';
import { useRepository } from '../inventory/repositoryContext';
import { useSyncStatus, type SyncStatus } from '../sync/syncStatus';
import { BottomSheet, Button, CheckIcon, WarningIcon } from '../ui';
import { Footnote } from './parts';

interface Props {
  onSignIn(): void;
  /** After signing out or deleting the account, with what to tell the person. */
  onLeft(notice: string): void;
}

const PROVIDERS: Record<string, string> = { google: 'Google', email: 'Email code' };

/**
 * Settings → Account (Account and DeleteAccount boards): the name the
 * household sees (Req 11.14), how you signed in, signing out and deleting the
 * account with the household rules spelled out (Req 8.3, 11.7).
 */
export function AccountScreen({ onSignIn, onLeft }: Props) {
  const auth = useAuthService();
  const repo = useRepository();
  const syncStatus = useSyncStatus();
  const { auth: state, remote, household, reload } = useHousehold();
  const me = household?.members.find((m) => m.is_me);
  const [name, setName] = useState<string | null>(null);
  const [nameStatus, setNameStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [deleting, setDeleting] = useState(false);
  const ids = { name: useId(), nameHelp: useId() };

  if (state.status !== 'signed_in' || !auth) {
    return (
      <div className="settings">
        <p className="lead">You’re not signed in. Everything is kept on this phone.</p>
        {state.status === 'signed_out' && (
          <Button block onClick={onSignIn}>
            Sign in
          </Button>
        )}
      </div>
    );
  }
  const user = state.user;
  const shownName = name ?? me?.name ?? '';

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

  // Req 11.14: blank goes back to the name from the sign-in.
  function saveName(e?: FormEvent) {
    e?.preventDefault();
    if (!remote || name === null) return;
    const next = name.trim().replace(/\s+/g, ' ');
    if (next === me?.name) {
      setName(null);
      return;
    }
    if (next.length > 40) {
      setError('Use a name of up to 40 characters.');
      return;
    }
    void run(async () => {
      await remote.setDisplayName(next);
      await reload();
      setName(null);
      void refreshMembers(remote, user.id);
      setNameStatus('Saved');
    });
  }

  const others = household ? household.members.filter((m) => !m.is_me) : [];
  const heir = household && household.role === 'owner' ? nextOwner(household) : null;

  return (
    <div className="settings">
      <form className="form-field" onSubmit={saveName} noValidate>
        <label className="form-label" htmlFor={ids.name}>
          Your name
        </label>
        <input
          id={ids.name}
          className="text-input"
          type="text"
          autoComplete="nickname"
          maxLength={40}
          disabled={!household || busy}
          aria-describedby={ids.nameHelp}
          value={shownName}
          onChange={(e) => {
            setNameStatus('');
            setName(e.target.value);
          }}
          onBlur={() => saveName()}
        />
        <span className="field-help" id={ids.nameHelp}>
          {nameStatus || `Shown to your household, like “Added by ${shownName.trim() || 'you'}”.`}
        </span>
      </form>

      <div className="group-card">
        <div className="info-row">
          <span className="info-label">Signed in with</span>
          <span className="info-value">{PROVIDERS[user.provider ?? 'email'] ?? user.provider}</span>
        </div>
        <div className="info-row">
          <span className="info-label">Email</span>
          <span className="info-value">{user.email}</span>
        </div>
        <SyncRow status={syncStatus} />
      </div>

      <Button
        variant="secondary"
        block
        className="tall"
        disabled={busy}
        onClick={() =>
          void run(async () => {
            await auth.signOut();
            onLeft('Signed out. Your food stays on this phone.');
          })
        }
      >
        Sign out
      </Button>
      <Button
        variant="danger-outline"
        block
        className="tall gap-above"
        disabled={busy}
        onClick={() => {
          setError('');
          setDeleting(true);
        }}
      >
        Delete account
      </Button>

      {error && !deleting && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}

      {deleting && (
        <BottomSheet
          title="Delete your account?"
          role="alertdialog"
          hideTitle
          onClose={() => !busy && setDeleting(false)}
        >
          <div className="danger-head">
            <span className="danger-icon" aria-hidden="true">
              <WarningIcon />
            </span>
            <h2 aria-hidden="true">Delete your account?</h2>
          </div>
          <ul className="tick-list">
            <li>
              <CheckIcon size={16} />
              Your sign-in, settings and notifications are deleted.
            </li>
            {household && others.length > 0 ? (
              <li>
                <CheckIcon size={16} />
                {household.name} keeps its food and saved recipes.
                {heir ? ` ${heir.name} becomes the owner.` : ''}
              </li>
            ) : (
              <li>
                <CheckIcon size={16} />
                You’re the only member, so {household?.name ?? 'your household'} and all its food
                are deleted too.
              </li>
            )}
            <li>
              <CheckIcon size={16} />
              Everything is cleared from this phone.
            </li>
          </ul>
          <Footnote>This can’t be undone. Export your data first if you want a copy.</Footnote>
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          <div className="stack-actions">
            <Button
              variant="danger"
              block
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await auth.deleteAccount();
                  await repo.clearAll();
                  onLeft('Your account and data have been deleted.');
                })
              }
            >
              {busy ? 'Deleting…' : 'Delete my account'}
            </Button>
            <Button variant="secondary" block disabled={busy} onClick={() => setDeleting(false)}>
              Cancel
            </Button>
          </div>
        </BottomSheet>
      )}
    </div>
  );
}

const timeFormat = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' });

/** Req 7.3: that this phone syncs, and when it last did. */
function SyncRow({ status }: { status: SyncStatus }) {
  if (status.state === 'off') return null;
  let value = 'Syncing…';
  if (status.state === 'error')
    value = `Couldn’t sync just now (${status.message}). It will try again shortly.`;
  else if (status.lastSyncedAt) {
    const at = status.lastSyncedAt;
    const day = toLocalIsoDate(at);
    value =
      day === toLocalIsoDate()
        ? `Today at ${timeFormat.format(at)}`
        : `${formatShortDate(day)} at ${timeFormat.format(at)}`;
  }
  return (
    <div className="info-row" role="status">
      <span className="info-label">Last synced</span>
      <span className={status.state === 'error' ? 'info-value error' : 'info-value'}>{value}</span>
    </div>
  );
}
