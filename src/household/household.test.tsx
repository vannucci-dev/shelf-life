import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App.tsx';
import { fakeAuth } from '../test/auth.ts';
import { fakeHousehold } from '../test/household.ts';
import { testRepository } from '../test/repository.ts';
import { announceHouseholdChange } from './events.ts';

const user = { id: 'user-1', email: 'lorenzo@example.test' };

const BEN = {
  user_id: 'user-2',
  name: 'Ben',
  role: 'member' as const,
  joined_at: '2026-12-02T09:00:00Z',
  is_me: false,
};

function open(path: string, household: ReturnType<typeof fakeHousehold>, signedIn = true) {
  window.history.replaceState(null, '', path);
  return render(
    <App
      repository={testRepository()}
      auth={fakeAuth(signedIn ? user : null)}
      sync={null}
      household={household.remote}
    />,
  );
}

async function householdSection() {
  const heading = await screen.findByRole('heading', { name: 'Household' });
  const section = heading.closest('section')!;
  await within(section).findByRole('list', { name: 'Members' });
  return within(section);
}

afterEach(() => {
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, 'share');
});

describe('Settings → Household', () => {
  it('is hidden while signed out', async () => {
    open('/settings', fakeHousehold(), false);
    expect(await screen.findByRole('heading', { name: 'Account' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Household' })).not.toBeInTheDocument();
  });

  it('shows the name and members, with the owner marked', async () => {
    const household = fakeHousehold();
    household.set({
      members: [
        {
          user_id: 'user-1',
          name: 'Lorenzo',
          role: 'owner',
          joined_at: '2026-12-01T09:00:00Z',
          is_me: true,
        },
        BEN,
      ],
    });
    open('/settings', household);
    const section = await householdSection();
    expect(section.getByText('Flat 3')).toBeInTheDocument();
    const rows = section.getAllByRole('listitem');
    expect(rows[0]).toHaveTextContent('Lorenzo (you)Owner');
    expect(rows[1]).toHaveTextContent('Ben');
  });

  it('lets the owner invite through the share sheet, and lists the invite to revoke', async () => {
    const share = vi.fn(async () => {});
    Object.defineProperty(navigator, 'share', { value: share, configurable: true });
    const household = fakeHousehold();
    open('/settings', household);
    const section = await householdSection();

    fireEvent.click(section.getByRole('button', { name: 'Invite someone' }));
    await waitFor(() => expect(share).toHaveBeenCalled());
    expect(share).toHaveBeenCalledWith(
      expect.objectContaining({ url: `${window.location.origin}/join/K7MPQ2` }),
    );
    expect(section.getByRole('group', { name: 'New invite' })).toHaveTextContent('K7MPQ2');
    const invites = await section.findByRole('list', { name: 'Open invites' });
    expect(invites).toHaveTextContent('K7MPQ2');

    fireEvent.click(section.getByRole('button', { name: 'Revoke invite K7MPQ2' }));
    await waitFor(() => expect(household.remote.revokeInvite).toHaveBeenCalledWith('K7MPQ2'));
    await waitFor(() =>
      expect(section.queryByRole('list', { name: 'Open invites' })).not.toBeInTheDocument(),
    );
  });

  it('copies the link when the phone has no share sheet', async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    open('/settings', fakeHousehold());
    const section = await householdSection();
    fireEvent.click(section.getByRole('button', { name: 'Invite someone' }));
    expect(
      await section.findByText('Invite link copied. Paste it into a message.'),
    ).toBeInTheDocument();
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/join/K7MPQ2`);
  });

  it('lets the owner rename the household and remove someone', async () => {
    const household = fakeHousehold();
    household.set({
      members: [
        {
          user_id: 'user-1',
          name: 'Lorenzo',
          role: 'owner',
          joined_at: '2026-12-01T09:00:00Z',
          is_me: true,
        },
        BEN,
      ],
    });
    open('/settings', household);
    const section = await householdSection();

    fireEvent.click(section.getByRole('button', { name: 'Rename' }));
    fireEvent.change(section.getByLabelText('Household name'), { target: { value: 'The flat' } });
    fireEvent.click(section.getByRole('button', { name: 'Save name' }));
    expect(await section.findByText('The flat')).toBeInTheDocument();
    expect(household.remote.rename).toHaveBeenCalledWith('The flat');

    fireEvent.click(section.getByRole('button', { name: 'Remove Ben' }));
    expect(section.getByRole('group')).toHaveTextContent('Remove Ben from The flat?');
    fireEvent.click(section.getByRole('button', { name: 'Yes, remove' }));
    await waitFor(() => expect(household.remote.removeMember).toHaveBeenCalledWith('user-2'));
    expect(await section.findByText('Ben was removed.')).toBeInTheDocument();
  });

  it('shows a member neither invites nor removals, and lets them leave', async () => {
    const household = fakeHousehold({
      role: 'member',
      members: [
        {
          user_id: 'user-3',
          name: 'Ann',
          role: 'owner',
          joined_at: '2026-11-01T09:00:00Z',
          is_me: false,
        },
        {
          user_id: 'user-1',
          name: 'Lorenzo',
          role: 'member',
          joined_at: '2026-12-01T09:00:00Z',
          is_me: true,
        },
      ],
    });
    open('/settings', household);
    const section = await householdSection();
    expect(section.queryByRole('button', { name: 'Invite someone' })).not.toBeInTheDocument();
    expect(section.queryByRole('button', { name: /^Remove/ })).not.toBeInTheDocument();
    expect(section.queryByRole('button', { name: 'Rename' })).not.toBeInTheDocument();

    fireEvent.click(section.getByRole('button', { name: 'Leave household…' }));
    fireEvent.click(section.getByRole('button', { name: 'Yes, leave' }));
    await waitFor(() => expect(household.remote.leave).toHaveBeenCalled());
    expect(await section.findByText('You left Flat 3.')).toBeInTheDocument();
  });

  it('does not offer leaving a household of one', async () => {
    open('/settings', fakeHousehold());
    const section = await householdSection();
    expect(section.queryByRole('button', { name: 'Leave household…' })).not.toBeInTheDocument();
  });

  it('opens the join page from a typed code', async () => {
    const household = fakeHousehold();
    open('/settings', household);
    const section = await householdSection();
    fireEvent.change(section.getByLabelText('Join another household'), {
      target: { value: 'k7mp q2' },
    });
    fireEvent.click(section.getByRole('button', { name: 'Continue' }));
    expect(window.location.pathname).toBe('/join/K7MPQ2');
    expect(await screen.findByRole('heading', { name: 'Join a household' })).toBeInTheDocument();
  });
});

describe('Joining from an invite link', () => {
  const preview = {
    status: 'ok' as const,
    household_name: 'Ann’s household',
    members: ['Ann', 'Ben'],
    expires_at: '2026-12-15T09:00:00Z',
    can_bring_items: true,
    my_item_count: 4,
    leaving_shared: false,
  };

  it('asks a signed-out visitor to sign in first', async () => {
    open('/join/K7MPQ2', fakeHousehold(), false);
    expect(await screen.findByText(/Sign in first/)).toBeInTheDocument();
    // The sign-in form appears once the auth check settles, which can lag the text.
    expect(
      await screen.findByRole('button', { name: 'Email me a sign-in link' }),
    ).toBeInTheDocument();
  });

  it('shows who is in the household and joins, bringing the items by default', async () => {
    const household = fakeHousehold();
    household.answerPreview(preview);
    household.answerJoin({ status: 'joined', household_id: 'household-2', brought_items: 4 });
    open('/join/k7mpq2', household);

    expect(await screen.findByText(/with Ann and Ben\?/)).toHaveTextContent(
      'Join Ann’s household with Ann and Ben?',
    );
    expect(household.remote.preview).toHaveBeenCalledWith('K7MPQ2');
    expect(screen.getByRole('radio', { name: 'Bring my 4 items' })).toBeChecked();

    fireEvent.click(screen.getByRole('button', { name: 'Join' }));
    expect(await screen.findByText(/You’ve joined/)).toHaveTextContent(
      'You’ve joined Ann’s household. Your 4 items came with you.',
    );
    expect(household.remote.join).toHaveBeenCalledWith('K7MPQ2', true);
  });

  it('can leave the items behind', async () => {
    const household = fakeHousehold();
    household.answerPreview(preview);
    household.answerJoin({ status: 'joined', household_id: 'household-2', brought_items: 0 });
    open('/join/K7MPQ2', household);
    fireEvent.click(await screen.findByRole('radio', { name: /Leave them behind/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Join' }));
    await waitFor(() => expect(household.remote.join).toHaveBeenCalledWith('K7MPQ2', false));
  });

  it('does not offer to bring items from a shared household', async () => {
    const household = fakeHousehold();
    household.answerPreview({ ...preview, can_bring_items: false, leaving_shared: true });
    open('/join/K7MPQ2', household);
    expect(await screen.findByText(/Its items stay there/)).toBeInTheDocument();
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
  });

  it('explains an expired invite and offers to type another code', async () => {
    const household = fakeHousehold();
    household.answerPreview({ status: 'expired' });
    open('/join/K7MPQ2', household);
    expect(await screen.findByRole('alert')).toHaveTextContent('That invite has expired.');
    expect(screen.getByLabelText('Invite code')).toBeInTheDocument();
  });

  it('says how long to wait after too many guesses', async () => {
    const household = fakeHousehold();
    household.answerPreview({ status: 'rate_limited', retry_after_seconds: 1500 });
    open('/join/K7MPQ2', household);
    expect(await screen.findByRole('alert')).toHaveTextContent('Wait 25 minutes');
  });

  it('asks for a code when the link has none or a malformed one', async () => {
    const household = fakeHousehold();
    open('/join/OOPS', household);
    expect(await screen.findByRole('alert')).toHaveTextContent('doesn’t look like an invite code');
    expect(household.remote.preview).not.toHaveBeenCalled();
  });
});

describe('Being removed', () => {
  it('tells the person which household they were removed from', async () => {
    open('/inventory', fakeHousehold());
    act(() => announceHouseholdChange({ removedFrom: 'Flat 3' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('You were removed from Flat 3.');
    fireEvent.click(screen.getByRole('button', { name: 'OK' }));
    expect(screen.queryByText(/You were removed/)).not.toBeInTheDocument();
  });

  it('says nothing after joining or leaving', async () => {
    open('/inventory', fakeHousehold());
    act(() => announceHouseholdChange({ removedFrom: null }));
    await new Promise((r) => setTimeout(r, 10));
    expect(screen.queryByText(/You were removed/)).not.toBeInTheDocument();
  });
});
