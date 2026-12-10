import { useEffect, useState } from 'react';
import { BottomSheet, Button, CopyIcon, ShareIcon } from '../ui';
import { untilLabel } from './useHousehold';
import {
  inviteLink,
  type HouseholdDetails,
  type HouseholdInvite,
  type HouseholdRemote,
} from './remote';

interface Props {
  household: HouseholdDetails;
  remote: HouseholdRemote;
  /** Called after a new invite was made, so the household page can list it. */
  onCreated(): void;
  onClose(): void;
}

/** The newest open invite, if it still has a day left; else a new one is made. */
function reusable(invites: readonly HouseholdInvite[]): HouseholdInvite | null {
  const dayAhead = Date.now() + 864e5;
  const open = invites
    .filter((i) => new Date(i.expires_at).getTime() > dayAhead)
    .sort((a, b) => b.expires_at.localeCompare(a.expires_at));
  return open[0] ?? null;
}

/**
 * Invite someone (Invite board, Req 11.2): share or copy the link, with the
 * code for typing in. Reuses an open invite rather than making a new one each
 * time, since a household can hold only 10.
 */
export function InviteSheet({ household, remote, onCreated, onClose }: Props) {
  const [invite, setInvite] = useState<HouseholdInvite | null>(() => reusable(household.invites));
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const canShare = typeof navigator.share === 'function';

  useEffect(() => {
    if (invite) return;
    let cancelled = false;
    remote.createInvite().then(
      (created) => {
        if (cancelled) return;
        setInvite(created);
        onCreated();
      },
      (e: unknown) =>
        !cancelled && setError(e instanceof Error ? e.message : 'Could not make an invite.'),
    );
    return () => {
      cancelled = true;
    };
    // Made once per opening.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function share() {
    if (!invite) return;
    const url = inviteLink(invite.code);
    try {
      await navigator.share({
        title: 'Shelf Life invite',
        text: `Join ${household.name} on Shelf Life, so we share one kitchen. Open the link, or type the code ${invite.code}.`,
        url,
      });
    } catch (e) {
      // Closing the share sheet isn't an error; anything else falls back to copying.
      if (!(e instanceof DOMException && e.name === 'AbortError')) await copy();
    }
  }

  async function copy() {
    if (!invite) return;
    try {
      await navigator.clipboard.writeText(inviteLink(invite.code));
      setCopied(true);
    } catch {
      setError('Couldn’t copy. Send the code below instead.');
    }
  }

  return (
    <BottomSheet title="Invite someone" onClose={onClose} className="invite-sheet">
      <p className="sheet-text">Send them the link. They sign in and join in one tap.</p>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <div className="stack-actions">
        {canShare && (
          <Button block disabled={!invite} onClick={() => void share()}>
            <ShareIcon />
            Share invite link
          </Button>
        )}
        <Button
          block
          variant={canShare ? 'secondary' : 'primary'}
          disabled={!invite}
          onClick={() => void copy()}
        >
          <CopyIcon />
          {copied ? 'Link copied' : 'Copy link'}
        </Button>
      </div>
      {invite ? (
        <>
          <p className="invite-code-line">
            <span>Or they can type the code</span>
            <strong className="invite-code">{invite.code}</strong>
          </p>
          <p className="footnote">
            Anyone with the link can join until {untilLabel(invite)}. You can cancel it from the
            household page.
          </p>
        </>
      ) : (
        !error && (
          <p className="footnote" role="status">
            Making a link…
          </p>
        )
      )}
      <span className="visually-hidden" role="status">
        {copied ? 'Invite link copied' : ''}
      </span>
    </BottomSheet>
  );
}
