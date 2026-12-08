import { useEffect, useId, useState, type FormEvent } from 'react';
import { useAuthService, useAuthState } from '../auth/authContext';
import { useOnlineStatus } from '../pwa/useOnlineStatus';
import { goToPath } from '../routing';
import { AccountSection } from '../settings/AccountSection';
import { useSyncNow } from '../sync/syncStatus';
import { useHouseholdRemote } from './householdContext';
import { inviteFailureMessage, normaliseCode, type InvitePreview } from './remote';

type State =
  | { name: 'loading' }
  | { name: 'preview'; preview: OpenInvite }
  | { name: 'failed'; message: string }
  | { name: 'joined'; household: string; brought: number };

interface Props {
  /** The code from the link, as typed. */
  code: string;
  onDone: () => void;
}

/**
 * Opening an invite (task 22, Req 11.3, 11.4, 12.2): sign in first (Google
 * brings the person back to this page), then "Join <household> with
 * <members>?", with the choice to bring one's items along.
 */
export function JoinScreen({ code: typed, onDone }: Props) {
  const auth = useAuthService();
  const authState = useAuthState(auth);
  const remote = useHouseholdRemote();
  const syncNow = useSyncNow();
  const online = useOnlineStatus();
  const code = normaliseCode(typed);
  const userId = authState.status === 'signed_in' ? authState.user.id : null;
  // Keyed by code and user, so a new link or account starts from "loading".
  const key = `${code}:${userId}`;
  const [result, setResult] = useState<{ key: string; state: State } | null>(null);
  const state: State = result?.key === key ? result.state : { name: 'loading' };
  const setState = (next: State) => setResult({ key, state: next });
  const [bring, setBring] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!remote || !code || !userId || !online) return;
    let cancelled = false;
    const show = (next: State) => setResult({ key: `${code}:${userId}`, state: next });
    void (async () => {
      try {
        // Send anything waiting first, so the item count is right and those items can come along.
        await syncNow();
        const preview = await remote.preview(code);
        if (cancelled) return;
        if (isOpenInvite(preview)) {
          show({ name: 'preview', preview });
        } else {
          show({
            name: 'failed',
            message: inviteFailureMessage(preview.status, preview.retry_after_seconds),
          });
        }
      } catch (e) {
        if (!cancelled) {
          show({
            name: 'failed',
            message: e instanceof Error ? e.message : 'Could not open the invite.',
          });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [remote, code, userId, online, syncNow]);

  if (!code) return <EnterCode initial={typed} />;

  if (!remote || authState.status === 'unavailable') {
    return (
      <p className="muted">
        Households need sign-in, which isn’t set up in this version of the app.
      </p>
    );
  }

  if (authState.status === 'loading') return <p className="muted">Checking sign-in…</p>;

  if (authState.status === 'signed_out') {
    return (
      <div className="join">
        <p>
          You’ve been invited to share a household on Shelf Life. Sign in first, then you’ll see who
          is in it before you join.
        </p>
        <AccountSection />
      </div>
    );
  }

  if (!online) {
    return <p className="muted">You’re offline. Joining a household needs a connection.</p>;
  }

  if (state.name === 'loading') return <p className="muted">Opening the invite…</p>;

  if (state.name === 'failed') {
    return (
      <div className="join">
        <p className="form-error" role="alert">
          {state.message}
        </p>
        <EnterCode initial="" />
      </div>
    );
  }

  if (state.name === 'joined') {
    return (
      <div className="join">
        <p role="status">
          You’ve joined <strong>{state.household}</strong>.
          {state.brought > 0 &&
            ` Your ${state.brought} ${state.brought === 1 ? 'item came' : 'items came'} with you.`}
        </p>
        <div className="chip-row">
          <button type="button" className="button" onClick={onDone}>
            Go to the inventory
          </button>
        </div>
      </div>
    );
  }

  const { preview } = state;
  if (preview.status === 'already_member') {
    return (
      <div className="join">
        <p>
          You’re already in <strong>{preview.household_name}</strong>.
        </p>
        <div className="chip-row">
          <button type="button" className="button" onClick={onDone}>
            Go to the inventory
          </button>
        </div>
      </div>
    );
  }

  const others = preview.members;
  const itemCount = preview.my_item_count;
  const offerBring = preview.can_bring_items && itemCount > 0;
  const items = `${itemCount} ${itemCount === 1 ? 'item' : 'items'}`;

  function join(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    void (async () => {
      try {
        await syncNow();
        const result = await remote!.join(code!, offerBring && bring);
        if (result.status === 'joined' || result.status === 'already_member') {
          // Swap this device over to the new household now rather than at the next sync.
          await syncNow();
          setState({
            name: 'joined',
            household: preview.household_name,
            brought: result.status === 'joined' ? result.brought_items : 0,
          });
        } else {
          setError(inviteFailureMessage(result.status, result.retry_after_seconds));
        }
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Could not join. Please try again.');
      } finally {
        setBusy(false);
      }
    })();
  }

  return (
    <form className="join" onSubmit={join}>
      <p className="join-question">
        Join <strong>{preview.household_name}</strong> with {listNames(others)}?
      </p>
      <p className="muted">
        You’ll share one inventory, barcode corrections and saved recipes. Your reminders and
        preferences stay your own.
      </p>

      {offerBring && (
        <fieldset className="check-list">
          <legend>You have {items} now</legend>
          <label className="check">
            <input type="radio" name="bring" checked={bring} onChange={() => setBring(true)} />
            Bring my {items}
          </label>
          <label className="check">
            <input type="radio" name="bring" checked={!bring} onChange={() => setBring(false)} />
            Leave them behind (they’ll be deleted)
          </label>
        </fieldset>
      )}
      {preview.leaving_shared && (
        <p className="muted">
          You’ll leave the household you’re in now. Its items stay there with the others.
        </p>
      )}

      <div className="chip-row">
        <button type="submit" className="button" disabled={busy}>
          {busy ? 'Joining…' : 'Join'}
        </button>
        <button type="button" className="button secondary" disabled={busy} onClick={onDone}>
          Not now
        </button>
      </div>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}

type OpenInvite = Extract<InvitePreview, { status: 'ok' | 'already_member' }>;

function isOpenInvite(preview: InvitePreview): preview is OpenInvite {
  return preview.status === 'ok' || preview.status === 'already_member';
}

function listNames(names: readonly string[]): string {
  if (names.length === 0) return 'nobody yet';
  if (names.length === 1) return names[0]!;
  if (names.length <= 3) return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
  return `${names.slice(0, 2).join(', ')} and ${names.length - 2} others`;
}

/** A link without a usable code, or a failed one: type the code instead. */
function EnterCode({ initial }: { initial: string }) {
  const [text, setText] = useState(initial);
  const [error, setError] = useState(initial ? 'That doesn’t look like an invite code.' : '');
  const id = useId();

  function submit(e: FormEvent) {
    e.preventDefault();
    const code = normaliseCode(text);
    if (!code) {
      setError('Invite codes have 6 letters and numbers, like K7MPQ2.');
      return;
    }
    setError('');
    goToPath(`/join/${code}`);
  }

  return (
    <form className="account-form" onSubmit={submit} noValidate>
      <div className="field">
        <label htmlFor={id}>Invite code</label>
        <input
          id={id}
          type="text"
          autoCapitalize="characters"
          autoComplete="off"
          spellCheck={false}
          maxLength={8}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
      </div>
      <div className="chip-row">
        <button type="submit" className="button">
          Continue
        </button>
      </div>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}
