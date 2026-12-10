import { useEffect, useId, useState, type FormEvent } from 'react';
import { useAuthService, useAuthState } from '../auth/authContext';
import { useOnlineStatus } from '../pwa/useOnlineStatus';
import { goToPath, replacePath, signInPath } from '../routing';
import { Avatar } from '../settings/parts';
import { useSyncNow } from '../sync/syncStatus';
import { Button, CodeBoxes, ScreenHeader, Skeleton, WarningIcon } from '../ui';
import { useHouseholdRemote } from './householdContext';
import { inviteFailureMessage, normaliseCode, type InvitePreview } from './remote';

type OpenInvite = Extract<InvitePreview, { status: 'ok' | 'already_member' }>;

type State =
  | { name: 'loading' }
  | { name: 'preview'; preview: OpenInvite }
  | { name: 'failed'; message: string };

interface Props {
  /** The code from the link, as typed. */
  code: string;
  onClose(): void;
  /** After joining, with what to tell the person. */
  onJoined(notice: string): void;
}

const OFFLINE_JOIN = 'You’re offline. Connect to join a household.';

/**
 * Joining a household (JoinCode, JoinCodeError, JoinConfirm and
 * JoinBringItems boards; Req 11.3, 11.4, 12.2): type a code or open a link,
 * sign in if needed (and come back here), see who is in it, choose what
 * happens to your own food, then join.
 */
export function JoinScreen({ code: typed, onClose, onJoined }: Props) {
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
  const [choosing, setChoosing] = useState(false);
  const [bring, setBring] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  // Signed out: sign in first, then come straight back to this invite (Req 12.2).
  const signedOut = authState.status === 'signed_out';
  useEffect(() => {
    if (signedOut && code) replacePath(signInPath(`/join/${code}`));
  }, [signedOut, code]);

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

  const heading = (title: string, onX = onClose) => (
    <ScreenHeader id="join-heading" title={title} onClose={onX} />
  );

  if (!remote || authState.status === 'unavailable') {
    return (
      <>
        {heading('Join a household')}
        <p className="lead">
          Households need sign-in, which isn’t set up in this version of the app.
        </p>
      </>
    );
  }

  if (!code) {
    return (
      <>
        {heading('Join a household')}
        <EnterCode
          initial={typed}
          error={typed ? 'Invite codes have 6 letters and numbers, like K7MPQ2.' : ''}
        />
      </>
    );
  }

  if (!online) {
    return (
      <>
        {heading('Join a household')}
        <EnterCode initial={code} error={OFFLINE_JOIN} />
      </>
    );
  }

  if (authState.status !== 'signed_in' || state.name === 'loading') {
    return (
      <>
        {heading('Join a household')}
        <Skeleton rows={3} label="Finding the household" />
      </>
    );
  }

  if (state.name === 'failed') {
    return (
      <>
        {heading('Join a household')}
        <EnterCode key={code} initial={code} error={state.message} />
      </>
    );
  }

  const { preview } = state;
  if (preview.status === 'already_member') {
    return (
      <>
        {heading('Join a household')}
        <div className="settings">
          <p className="lead">
            You’re already in <strong>{preview.household_name}</strong>.
          </p>
          <Button block className="tall" onClick={onClose}>
            Go to Home
          </Button>
        </div>
      </>
    );
  }

  const itemCount = preview.my_item_count;
  const offerBring = preview.can_bring_items && itemCount > 0;
  const items = `${itemCount} ${itemCount === 1 ? 'item' : 'items'}`;

  function join() {
    setBusy(true);
    setError('');
    void (async () => {
      try {
        await syncNow();
        const result = await remote!.join(code!, offerBring && bring);
        if (result.status === 'joined' || result.status === 'already_member') {
          // Swap this device over to the new household now rather than at the next sync.
          await syncNow();
          const brought = result.status === 'joined' ? result.brought_items : 0;
          onJoined(
            `You joined ${preview.household_name}.` +
              (brought > 0
                ? ` Your ${brought} ${brought === 1 ? 'item came' : 'items came'} too.`
                : ''),
          );
        } else {
          setError(inviteFailureMessage(result.status, result.retry_after_seconds));
          setBusy(false);
        }
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Could not join. Please try again.');
        setBusy(false);
      }
    })();
  }

  const errorLine = error && (
    <p className="form-error" role="alert">
      {error}
    </p>
  );

  if (choosing) {
    return (
      <>
        {heading(`Join ${preview.household_name}`, () => setChoosing(false))}
        <div className="settings has-action-bar">
          <p className="lead">
            You already have <strong>{items}</strong> on Shelf Life. What should happen to them?
          </p>
          <div className="radio-cards" role="radiogroup" aria-label="Your items">
            <button
              type="button"
              role="radio"
              aria-checked={bring}
              className="radio-card"
              onClick={() => setBring(true)}
            >
              <span className="radio-dot" aria-hidden="true" />
              <span className="radio-card-text">
                <strong>Bring them with me</strong>
                <span>
                  Everyone in {preview.household_name} will see them. If they already have the same
                  thing, you’ll both have it listed.
                </span>
              </span>
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={!bring}
              className="radio-card"
              onClick={() => setBring(false)}
            >
              <span className="radio-dot" aria-hidden="true" />
              <span className="radio-card-text">
                <strong>Start fresh</strong>
                <span>Your {items} and saved recipes are deleted. Your settings stay.</span>
              </span>
            </button>
          </div>
          {errorLine}
        </div>
        <div className="action-bar">
          <Button className="grow" disabled={busy} onClick={join}>
            {busy ? 'Joining…' : bring ? `Join with my ${items}` : 'Join and start fresh'}
          </Button>
        </div>
      </>
    );
  }

  return (
    <>
      {heading('Join a household')}
      <div className="settings">
        <section className="join-card" aria-labelledby="join-name">
          <div className="join-card-head">
            <span>You’re invited to</span>
            <h2 id="join-name">{preview.household_name}</h2>
          </div>
          <ul className="join-members" aria-label="Members">
            {preview.members.map((name, i) => (
              <li key={`${name}-${i}`}>
                <Avatar name={name} large />
                <span className="list-row-text">
                  <span className="person-name">{name}</span>
                  {/* Members come oldest first, and the owner is always the longest-standing. */}
                  <span className="list-row-sub">{i === 0 ? 'Owner' : 'Member'}</span>
                </span>
              </li>
            ))}
          </ul>
          <p>
            You’ll share one inventory, saved recipes and recipe ideas. Your notifications and diet
            settings stay your own.
          </p>
          {preview.leaving_shared && (
            <p>You’ll leave the household you’re in now. Its food stays there with the others.</p>
          )}
        </section>
        {errorLine}
        <div className="stack-actions">
          <Button block disabled={busy} onClick={() => (offerBring ? setChoosing(true) : join())}>
            {busy ? 'Joining…' : `Join ${preview.household_name}`}
          </Button>
          <Button variant="secondary" block disabled={busy} onClick={onClose}>
            Not now
          </Button>
        </div>
      </div>
    </>
  );
}

function isOpenInvite(preview: InvitePreview): preview is OpenInvite {
  return preview.status === 'ok' || preview.status === 'already_member';
}

/** Type the code (JoinCode board), with why the last one didn't work (JoinCodeError board). */
function EnterCode({ initial, error: shown }: { initial: string; error: string }) {
  const [text, setText] = useState(
    () => normaliseCode(initial) ?? initial.toUpperCase().slice(0, 6),
  );
  const [error, setError] = useState(shown);
  const ids = { code: useId(), help: useId(), error: useId() };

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
    <form className="settings" onSubmit={submit} noValidate>
      <p className="lead" id={ids.help}>
        Type the 6-character code from the person who invited you. If they sent you a link, just
        open it instead.
      </p>
      <div className="form-field">
        <label className="form-label" htmlFor={ids.code}>
          Invite code
        </label>
        <CodeBoxes
          id={ids.code}
          kind="code"
          value={text}
          onChange={(v) => {
            setError('');
            setText(v);
          }}
          invalid={Boolean(error)}
          describedBy={error ? ids.error : ids.help}
        />
        {error && (
          <p className="code-error" role="alert" id={ids.error}>
            <WarningIcon size={18} />
            <span>{error}</span>
          </p>
        )}
      </div>
      <Button type="submit" block className="tall">
        Find household
      </Button>
    </form>
  );
}
