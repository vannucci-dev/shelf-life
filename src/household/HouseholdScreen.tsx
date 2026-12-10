import { useId, useState, type FormEvent } from 'react';
import { Footnote, Group, PersonRow, AddRow } from '../settings/parts';
import { useSyncNow } from '../sync/syncStatus';
import { BottomSheet, Button, PencilIcon, ScreenHeader, Skeleton } from '../ui';
import { InviteSheet } from './InviteSheet';
import type { HouseholdMember } from './remote';
import { memberLine, nextOwner, untilLabel, useHousehold } from './useHousehold';

type Sheet =
  | { kind: 'invite' }
  | { kind: 'rename' }
  | { kind: 'leave' }
  | { kind: 'remove'; member: HouseholdMember }
  | null;

interface Props {
  onClose(): void;
  onJoin(): void;
  onSignIn(): void;
  /** A short confirmation, shown as a toast. */
  onNotice(text: string): void;
}

/**
 * Settings → Household (Household board, Req 11.2, 11.5, 11.7, 11.11): the
 * members with when they joined, open invites (owner), inviting, renaming
 * (owner), removing someone (owner) and leaving.
 */
export function HouseholdScreen({ onClose, onJoin, onSignIn, onNotice }: Props) {
  const { auth, remote, household, error: loadError, reload } = useHousehold();
  const syncNow = useSyncNow();
  const [sheet, setSheet] = useState<Sheet>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [name, setName] = useState('');
  const nameId = useId();

  const header = (title: string, rename = false) => (
    <ScreenHeader
      id="household-heading"
      title={title}
      onClose={onClose}
      actions={
        rename && (
          <button
            type="button"
            className="round-button"
            aria-label="Rename household"
            onClick={() => {
              setName(title);
              setError('');
              setSheet({ kind: 'rename' });
            }}
          >
            <PencilIcon size={18} />
          </button>
        )
      }
    />
  );

  if (auth.status !== 'signed_in' || !remote) {
    return (
      <>
        {header('Household')}
        <div className="settings">
          <p className="lead">Sign in to share your kitchen with the people you live with.</p>
          {auth.status === 'signed_out' && (
            <Button block onClick={onSignIn}>
              Sign in
            </Button>
          )}
        </div>
      </>
    );
  }

  if (!household) {
    return (
      <>
        {header('Household')}
        {loadError ? (
          <div className="settings">
            <p className="form-error" role="alert">
              {loadError}
            </p>
            <Button variant="secondary" block onClick={() => void reload()}>
              Try again
            </Button>
          </div>
        ) : (
          <Skeleton rows={3} />
        )}
      </>
    );
  }

  const owner = household.role === 'owner';
  const alone = household.members.length === 1;
  const heir = owner ? nextOwner(household) : null;

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await action();
      setSheet(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong. Please try again.');
    } finally {
      setBusy(false);
    }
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
      await reload();
    });
  }

  const closeSheet = () => {
    if (busy) return;
    setError('');
    setSheet(null);
  };
  const sheetError = error && (
    <p className="form-error" role="alert">
      {error}
    </p>
  );

  return (
    <>
      {header(household.name, owner)}
      <div className="settings">
        <Group title={`Members · ${household.members.length}`} label="Members">
          {household.members.map((m) => (
            <PersonRow
              key={m.user_id}
              name={m.name}
              line={memberLine(m)}
              trailing={
                owner &&
                !m.is_me && (
                  <Button
                    variant="danger-outline"
                    className="small"
                    aria-label={`Remove ${m.name}`}
                    onClick={() => {
                      setError('');
                      setSheet({ kind: 'remove', member: m });
                    }}
                  >
                    Remove
                  </Button>
                )
              }
            />
          ))}
        </Group>

        {owner && (
          <Group title="Invites">
            {household.invites.map((inv) => (
              <div key={inv.code} className="person-row">
                <span className="list-row-text">
                  <span className="person-name">Invite link · {inv.code}</span>
                  <span className="list-row-sub">Works until {untilLabel(inv)}</span>
                </span>
                <Button
                  variant="danger-outline"
                  className="small"
                  aria-label={`Cancel invite ${inv.code}`}
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      await remote.revokeInvite(inv.code);
                      await reload();
                      onNotice(`Invite ${inv.code} cancelled`);
                    })
                  }
                >
                  Cancel
                </Button>
              </div>
            ))}
            <AddRow label="Invite someone" onPress={() => setSheet({ kind: 'invite' })} />
          </Group>
        )}

        {error && !sheet && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}

        {alone ? (
          <>
            <Button variant="secondary" block className="tall" onClick={onJoin}>
              Join another household
            </Button>
            <Footnote>Got a code from someone? Join their household instead of this one.</Footnote>
          </>
        ) : (
          <>
            <Button
              variant="danger-outline"
              block
              className="tall"
              onClick={() => {
                setError('');
                setSheet({ kind: 'leave' });
              }}
            >
              Leave household
            </Button>
            <Footnote>
              {heir
                ? `If you leave, ${heir.name} becomes the owner. The food stays with the household.`
                : 'If you leave, the food stays with the household and you start again with an empty kitchen.'}
            </Footnote>
          </>
        )}
      </div>

      {sheet?.kind === 'invite' && (
        <InviteSheet
          household={household}
          remote={remote}
          onCreated={() => void reload()}
          onClose={() => setSheet(null)}
        />
      )}

      {sheet?.kind === 'rename' && (
        <BottomSheet title="Rename household" onClose={closeSheet}>
          <form className="sheet-form" onSubmit={rename} noValidate>
            <div className="form-field">
              <label className="form-label" htmlFor={nameId}>
                Household name
              </label>
              <input
                id={nameId}
                className="text-input"
                type="text"
                maxLength={60}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>
            {sheetError}
            <Button type="submit" block disabled={busy}>
              Save name
            </Button>
          </form>
        </BottomSheet>
      )}

      {sheet?.kind === 'remove' && (
        <BottomSheet title={`Remove ${sheet.member.name}?`} role="alertdialog" onClose={closeSheet}>
          <p className="sheet-text">
            The food stays in {household.name}. {sheet.member.name}’s phone clears it at the next
            sync, and they start again on their own.
          </p>
          {sheetError}
          <div className="stack-actions">
            <Button
              variant="danger"
              block
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await remote.removeMember(sheet.member.user_id);
                  await reload();
                  onNotice(`${sheet.member.name} was removed`);
                })
              }
            >
              Remove {sheet.member.name}
            </Button>
            <Button variant="secondary" block disabled={busy} onClick={closeSheet}>
              Cancel
            </Button>
          </div>
        </BottomSheet>
      )}

      {sheet?.kind === 'leave' && (
        <BottomSheet title={`Leave ${household.name}?`} role="alertdialog" onClose={closeSheet}>
          <p className="sheet-text">
            Its food stays with the others and is cleared from this phone. You start again with an
            empty kitchen of your own.
            {heir ? ` ${heir.name} becomes the owner.` : ''}
          </p>
          {sheetError}
          <div className="stack-actions">
            <Button
              variant="danger"
              block
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await remote.leave();
                  await syncNow();
                  await reload();
                  onNotice(`You left ${household.name}`);
                  onClose();
                })
              }
            >
              Leave household
            </Button>
            <Button variant="secondary" block disabled={busy} onClick={closeSheet}>
              Cancel
            </Button>
          </div>
        </BottomSheet>
      )}
    </>
  );
}
