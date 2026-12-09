import { useCallback, useEffect, useId, useState, type FormEvent } from 'react';
import { useAuthService, useAuthState } from '../auth/authContext';
import { goToPath } from '../routing';
import { useSyncNow } from '../sync/syncStatus';
import { onHouseholdChange } from './events';
import { refreshMembers } from './members';
import { useHouseholdRemote } from './householdContext';
import {
  inviteLink,
  normaliseCode,
  type HouseholdDetails,
  type HouseholdInvite,
  type HouseholdMember,
} from './remote';

type Confirm = { kind: 'leave' } | { kind: 'remove'; member: HouseholdMember } | null;

const dayFormat = new Intl.DateTimeFormat(undefined, {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
});

/**
 * Settings → Household (task 22, Req 11.2, 11.3, 11.5, 11.7, 11.11): the name
 * and members, invites (owner), joining with a code, leaving and removing
 * someone (owner). Shown only when signed in, since households live on the server.
 */
export function HouseholdSection() {
  const auth = useAuthService();
  const authState = useAuthState(auth);
  const remote = useHouseholdRemote();
  const syncNow = useSyncNow();
  const userId = authState.status === 'signed_in' ? authState.user.id : null;
  // Keyed by user, so a different account never sees the last one's household.
  const [loaded, setLoaded] = useState<{ userId: string; details: HouseholdDetails } | null>(null);
  const household = loaded && loaded.userId === userId ? loaded.details : null;
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState('');
  const [editingMyName, setEditingMyName] = useState(false);
  const [myName, setMyName] = useState('');
  const [codeText, setCodeText] = useState('');
  const [shared, setShared] = useState<HouseholdInvite | null>(null);
  const [confirm, setConfirm] = useState<Confirm>(null);
  const ids = {
    name: useId(),
    myName: useId(),
    myNameHelp: useId(),
    code: useId(),
    codeHelp: useId(),
  };

  // Fetches the household again; returns once it has arrived (or failed).
  const load = useCallback(async () => {
    if (!remote || !userId) return;
    try {
      const details = await remote.get();
      setLoaded({ userId, details });
      setLoadError('');
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : 'Could not load your household.');
    }
  }, [remote, userId]);

  useEffect(() => {
    if (!userId) return;
    const timer = setTimeout(() => void load(), 0);
    const stop = onHouseholdChange(() => void load());
    return () => {
      clearTimeout(timer);
      stop();
    };
  }, [userId, load]);

  if (!remote || !userId) return null;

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

  async function shareInvite(invite: HouseholdInvite) {
    const url = inviteLink(invite.code);
    const text = `Join ${household?.name ?? 'my household'} on Shelf Life, so we share one inventory. Open the link, or enter the code ${invite.code} in Settings.`;
    if (typeof navigator.share === 'function') {
      try {
        await navigator.share({ title: 'Shelf Life invite', text, url });
        return;
      } catch (e) {
        // Closing the share sheet isn't an error; anything else falls back to copying.
        if (e instanceof DOMException && e.name === 'AbortError') return;
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      setNotice('Invite link copied. Paste it into a message.');
    } catch {
      setNotice('Copy the link or the code below and send it.');
    }
  }

  function invite() {
    void run(async () => {
      const created = await remote!.createInvite();
      setShared(created);
      await load();
      await shareInvite(created);
    });
  }

  function rename(e: FormEvent) {
    e.preventDefault();
    const next = name.trim();
    if (!next || next.length > 60) {
      setError('Give the household a name of 1 to 60 characters.');
      return;
    }
    void run(async () => {
      await remote!.rename(next);
      setRenaming(false);
      await load();
      setNotice('Renamed.');
    });
  }

  // Req 11.14: the name other members see. Blank goes back to the sign-in name.
  function saveMyName(e: FormEvent) {
    e.preventDefault();
    const next = myName.trim().replace(/\s+/g, ' ');
    if (next.length > 40) {
      setError('Use a name of up to 40 characters.');
      return;
    }
    void run(async () => {
      const shown = await remote!.setDisplayName(next);
      setEditingMyName(false);
      await load();
      void refreshMembers(remote!, userId!);
      setNotice(`Others in your household now see you as ${shown}.`);
    });
  }

  function joinWithCode(e: FormEvent) {
    e.preventDefault();
    const code = normaliseCode(codeText);
    if (!code) {
      setError('Enter the 6-character code from the invite.');
      return;
    }
    goToPath(`/join/${code}`);
  }

  if (!household) {
    return (
      <section className="settings-section" aria-labelledby="settings-household">
        <h3 id="settings-household">Household</h3>
        {loadError ? (
          <>
            <p className="form-error" role="alert">
              {loadError}
            </p>
            <div className="chip-row">
              <button type="button" className="button secondary" onClick={() => void load()}>
                Try again
              </button>
            </div>
          </>
        ) : (
          <p className="muted">Loading…</p>
        )}
      </section>
    );
  }

  const owner = household.role === 'owner';
  const alone = household.members.length === 1;
  const me = household.members.find((m) => m.is_me);

  return (
    <section className="settings-section" aria-labelledby="settings-household">
      <h3 id="settings-household">Household</h3>
      <p className="muted">
        {alone
          ? 'Invite the people you live with to share one inventory. Everyone can add, edit and finish items; reminders and preferences stay your own.'
          : 'Everyone here shares the inventory, barcode corrections and saved recipes. Reminders and preferences are your own.'}
      </p>

      {renaming ? (
        <form className="account-form" onSubmit={rename} noValidate>
          <div className="field">
            <label htmlFor={ids.name}>Household name</label>
            <input
              id={ids.name}
              type="text"
              maxLength={60}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div className="chip-row">
            <button type="submit" className="button" disabled={busy}>
              Save name
            </button>
            <button
              type="button"
              className="button secondary"
              disabled={busy}
              onClick={() => setRenaming(false)}
            >
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <p className="household-name">
          <strong>{household.name}</strong>
          {owner && (
            <>
              {' '}
              <button
                type="button"
                className="link-button"
                onClick={() => {
                  setName(household.name);
                  setError('');
                  setRenaming(true);
                }}
              >
                Rename
              </button>
            </>
          )}
        </p>
      )}

      <ul className="member-list" aria-label="Members">
        {household.members.map((m) => (
          <li key={m.user_id} className="member-row">
            <span>
              {m.name}
              {m.is_me && <span className="muted"> (you)</span>}
              {m.role === 'owner' && <span className="member-badge">Owner</span>}
            </span>
            {owner && !m.is_me && (
              <button
                type="button"
                className="link-button danger-text"
                aria-label={`Remove ${m.name}`}
                disabled={busy}
                onClick={() => setConfirm({ kind: 'remove', member: m })}
              >
                Remove
              </button>
            )}
          </li>
        ))}
      </ul>

      {editingMyName ? (
        <form className="account-form" onSubmit={saveMyName} noValidate>
          <div className="field">
            <label htmlFor={ids.myName}>Your name</label>
            <input
              id={ids.myName}
              type="text"
              autoComplete="nickname"
              maxLength={40}
              aria-describedby={ids.myNameHelp}
              value={myName}
              onChange={(e) => setMyName(e.target.value)}
            />
            <span id={ids.myNameHelp} className="muted">
              Shown to the people in your household, for example next to items you add. Leave it
              blank to use the name from your sign-in.
            </span>
          </div>
          <div className="chip-row">
            <button type="submit" className="button" disabled={busy}>
              Save
            </button>
            <button
              type="button"
              className="button secondary"
              disabled={busy}
              onClick={() => setEditingMyName(false)}
            >
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <p className="household-name">
          <span className="muted">You appear as</span> <strong>{me?.name}</strong>{' '}
          <button
            type="button"
            className="link-button"
            aria-label="Change your name"
            onClick={() => {
              setMyName(me?.name ?? '');
              setError('');
              setEditingMyName(true);
            }}
          >
            Change
          </button>
        </p>
      )}

      {confirm && (
        <div className="account-danger" role="group" aria-labelledby="household-confirm">
          <p id="household-confirm">
            {confirm.kind === 'leave'
              ? `Leave ${household.name}? Its items stay with the others and are removed from your devices. You’ll start again with an empty inventory of your own.`
              : `Remove ${confirm.member.name} from ${household.name}? The items stay here. Their devices clear the household’s items at their next sync, and they start again on their own.`}
          </p>
          <div className="chip-row">
            <button
              type="button"
              className="button danger"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  if (confirm.kind === 'leave') {
                    await remote.leave();
                    setConfirm(null);
                    await syncNow();
                    await load();
                    setNotice(`You left ${household.name}.`);
                  } else {
                    await remote.removeMember(confirm.member.user_id);
                    setConfirm(null);
                    await load();
                    setNotice(`${confirm.member.name} was removed.`);
                  }
                })
              }
            >
              {confirm.kind === 'leave' ? 'Yes, leave' : 'Yes, remove'}
            </button>
            <button
              type="button"
              className="button secondary"
              disabled={busy}
              onClick={() => setConfirm(null)}
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {owner && (
        <>
          <div className="chip-row">
            <button type="button" className="button" disabled={busy} onClick={invite}>
              Invite someone
            </button>
          </div>
          {shared && (
            <div className="invite-card" role="group" aria-label="New invite">
              <p>
                Send this link, or the code <strong className="invite-code">{shared.code}</strong>,
                to the person you’re inviting. They sign in (Google works) and confirm. It works for
                7 days.
              </p>
              <p className="invite-link">{inviteLink(shared.code)}</p>
              <div className="chip-row">
                <button
                  type="button"
                  className="button secondary"
                  onClick={() => void shareInvite(shared)}
                >
                  {typeof navigator.share === 'function' ? 'Share again' : 'Copy link'}
                </button>
              </div>
            </div>
          )}
          {household.invites.length > 0 && (
            <>
              <h4 className="settings-subheading">Open invites</h4>
              <ul className="member-list" aria-label="Open invites">
                {household.invites.map((inv) => (
                  <li key={inv.code} className="member-row">
                    <span>
                      <span className="invite-code">{inv.code}</span>{' '}
                      <span className="muted">
                        until {dayFormat.format(new Date(inv.expires_at))}
                      </span>
                    </span>
                    <button
                      type="button"
                      className="link-button danger-text"
                      aria-label={`Revoke invite ${inv.code}`}
                      disabled={busy}
                      onClick={() =>
                        void run(async () => {
                          await remote.revokeInvite(inv.code);
                          if (shared?.code === inv.code) setShared(null);
                          await load();
                          setNotice(`Invite ${inv.code} revoked.`);
                        })
                      }
                    >
                      Revoke
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}

      <form className="account-form" onSubmit={joinWithCode} noValidate>
        <div className="field">
          <label htmlFor={ids.code}>Join another household</label>
          <input
            id={ids.code}
            type="text"
            autoCapitalize="characters"
            autoComplete="off"
            spellCheck={false}
            maxLength={8}
            placeholder="Invite code"
            aria-describedby={ids.codeHelp}
            value={codeText}
            onChange={(e) => setCodeText(e.target.value)}
          />
          <span id={ids.codeHelp} className="muted">
            Got a code from someone? Enter it to see their household before you join.
          </span>
        </div>
        <div className="chip-row">
          <button type="submit" className="button secondary" disabled={busy}>
            Continue
          </button>
          {!alone && !confirm && (
            <button
              type="button"
              className="button danger"
              disabled={busy}
              onClick={() => {
                setError('');
                setConfirm({ kind: 'leave' });
              }}
            >
              Leave household…
            </button>
          )}
        </div>
      </form>

      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
    </section>
  );
}
