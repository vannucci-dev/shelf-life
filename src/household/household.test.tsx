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

afterEach(() => {
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, 'share');
});

const LORENZO = {
  user_id: 'user-1',
  name: 'Lorenzo',
  role: 'owner' as const,
  joined_at: '2026-12-01T09:00:00Z',
  is_me: true,
};

describe('Settings → Household', () => {
  it('asks a signed-out person to sign in instead', async () => {
    open('/settings', fakeHousehold(), false);
    const group = await screen.findByRole('region', { name: 'Household' });
    fireEvent.click(within(group).getByRole('button', { name: 'Sign in' }));
    expect(window.location.pathname + window.location.search).toBe('/sign-in?next=%2Fsettings');
  });

  it('shows the name and members on Settings, and opens the household page', async () => {
    const household = fakeHousehold();
    household.set({ members: [LORENZO, BEN] });
    open('/settings', household);
    expect(await screen.findByRole('heading', { name: 'Household · Flat 3' })).toBeInTheDocument();
    const manage = screen.getByRole('button', { name: /Manage household/ });
    expect(manage).toHaveTextContent('LorenzoYou · owner');
    expect(manage).toHaveTextContent('BenMember · joined 2 Dec');

    fireEvent.click(manage);
    expect(window.location.pathname).toBe('/settings/household');
    expect(await screen.findByRole('heading', { name: 'Flat 3', level: 1 })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Members · 2' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(window.location.pathname).toBe('/settings');
  });

  it('invites through the share sheet, then lists the invite to cancel', async () => {
    const share = vi.fn(async () => {});
    Object.defineProperty(navigator, 'share', { value: share, configurable: true });
    const household = fakeHousehold();
    open('/settings/household', household);

    fireEvent.click(await screen.findByRole('button', { name: 'Invite someone' }));
    const sheet = screen.getByRole('dialog', { name: 'Invite someone' });
    expect(await within(sheet).findByText('K7MPQ2')).toBeInTheDocument();
    fireEvent.click(within(sheet).getByRole('button', { name: 'Share invite link' }));
    await waitFor(() =>
      expect(share).toHaveBeenCalledWith(
        expect.objectContaining({ url: `${window.location.origin}/join/K7MPQ2` }),
      ),
    );
    fireEvent.click(within(sheet).getByRole('button', { name: 'Copy link' }));
    fireEvent.keyDown(window, { key: 'Escape' });

    expect(await screen.findByText('Invite link · K7MPQ2')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel invite K7MPQ2' }));
    await waitFor(() => expect(household.remote.revokeInvite).toHaveBeenCalledWith('K7MPQ2'));
    await waitFor(() => expect(screen.queryByText('Invite link · K7MPQ2')).not.toBeInTheDocument());
  });

  it('reuses an open invite rather than making another', async () => {
    const household = fakeHousehold({
      invites: [{ code: 'ABCDEF', expires_at: new Date(Date.now() + 5 * 864e5).toISOString() }],
    });
    open('/settings', household);
    fireEvent.click(await screen.findByRole('button', { name: 'Invite someone' }));
    expect(await screen.findByText('ABCDEF')).toBeInTheDocument();
    expect(household.remote.createInvite).not.toHaveBeenCalled();
  });

  it('copies the link when the phone has no share sheet', async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    open('/settings', fakeHousehold());
    fireEvent.click(await screen.findByRole('button', { name: 'Invite someone' }));
    const sheet = screen.getByRole('dialog', { name: 'Invite someone' });
    expect(within(sheet).queryByRole('button', { name: /Share/ })).not.toBeInTheDocument();
    await within(sheet).findByText('K7MPQ2');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Copy link' }));
    expect(await within(sheet).findByRole('button', { name: 'Link copied' })).toBeInTheDocument();
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/join/K7MPQ2`);
  });

  it('lets the owner rename the household and remove someone', async () => {
    const household = fakeHousehold();
    household.set({ members: [LORENZO, BEN] });
    open('/settings/household', household);

    fireEvent.click(await screen.findByRole('button', { name: 'Rename household' }));
    fireEvent.change(screen.getByLabelText('Household name'), { target: { value: 'The flat' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save name' }));
    expect(await screen.findByRole('heading', { name: 'The flat', level: 1 })).toBeInTheDocument();
    expect(household.remote.rename).toHaveBeenCalledWith('The flat');

    expect(screen.getByText(/If you leave, Ben becomes the owner/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Remove Ben' }));
    const sheet = screen.getByRole('alertdialog', { name: 'Remove Ben?' });
    expect(sheet).toHaveTextContent('The food stays in The flat.');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Remove Ben' }));
    await waitFor(() => expect(household.remote.removeMember).toHaveBeenCalledWith('user-2'));
    expect(await screen.findByText('Ben was removed')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Members · 1' })).toBeInTheDocument();
  });

  it('shows a member neither invites nor removals, and lets them leave', async () => {
    const household = fakeHousehold({
      role: 'member',
      members: [
        {
          ...BEN,
          user_id: 'user-3',
          name: 'Ann',
          role: 'owner',
          joined_at: '2026-11-01T09:00:00Z',
        },
        { ...LORENZO, role: 'member' },
      ],
    });
    open('/settings/household', household);
    expect(await screen.findByRole('heading', { name: 'Members · 2' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Invite someone' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Remove/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Rename household' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Leave household' }));
    const sheet = screen.getByRole('alertdialog', { name: 'Leave Flat 3?' });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Leave household' }));
    await waitFor(() => expect(household.remote.leave).toHaveBeenCalled());
    expect(await screen.findByText('You left Flat 3')).toBeInTheDocument();
    expect(window.location.pathname).toBe('/settings');
  });

  it('offers joining another household instead of leaving a household of one', async () => {
    open('/settings/household', fakeHousehold());
    fireEvent.click(await screen.findByRole('button', { name: 'Join another household' }));
    expect(screen.queryByRole('button', { name: 'Leave household' })).not.toBeInTheDocument();
    expect(window.location.pathname).toBe('/join');
    expect(await screen.findByRole('heading', { name: 'Join a household' })).toBeInTheDocument();
  });
});

describe('Joining a household', () => {
  const preview = {
    status: 'ok' as const,
    household_name: 'Ann’s household',
    members: ['Ann', 'Ben'],
    expires_at: '2026-12-15T09:00:00Z',
    can_bring_items: true,
    my_item_count: 4,
    leaving_shared: false,
  };

  it('finds a household from a typed code', async () => {
    const household = fakeHousehold();
    household.answerPreview(preview);
    open('/join', household);
    fireEvent.change(await screen.findByLabelText('Invite code'), {
      target: { value: 'k7mp q2' },
    });
    expect(screen.getByLabelText('Invite code')).toHaveValue('K7MPQ2');
    fireEvent.click(screen.getByRole('button', { name: 'Find household' }));
    expect(window.location.pathname).toBe('/join/K7MPQ2');
    expect(await screen.findByRole('heading', { name: 'Ann’s household' })).toBeInTheDocument();
  });

  it('sends a signed-out visitor to sign in, and back to the invite after', async () => {
    open('/join/K7MPQ2', fakeHousehold(), false);
    expect(await screen.findByText(/You’ve been invited to a household/)).toBeInTheDocument();
    expect(window.location.pathname + window.location.search).toBe(
      '/sign-in?next=%2Fjoin%2FK7MPQ2',
    );
  });

  it('shows who is in the household, asks about my items, and joins bringing them', async () => {
    const household = fakeHousehold();
    household.answerPreview(preview);
    household.answerJoin({ status: 'joined', household_id: 'household-2', brought_items: 4 });
    open('/join/k7mpq2', household);

    const members = await screen.findByRole('list', { name: 'Members' });
    expect(members).toHaveTextContent('AnnOwner');
    expect(members).toHaveTextContent('BenMember');
    expect(household.remote.preview).toHaveBeenCalledWith('K7MPQ2');

    fireEvent.click(screen.getByRole('button', { name: 'Join Ann’s household' }));
    expect(
      await screen.findByRole('heading', { name: 'Join Ann’s household' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /Bring them with me/ })).toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: 'Join with my 4 items' }));

    expect(
      await screen.findByText('You joined Ann’s household. Your 4 items came too.'),
    ).toBeInTheDocument();
    expect(household.remote.join).toHaveBeenCalledWith('K7MPQ2', true);
    expect(window.location.pathname).toBe('/');
  });

  it('can start fresh', async () => {
    const household = fakeHousehold();
    household.answerPreview(preview);
    household.answerJoin({ status: 'joined', household_id: 'household-2', brought_items: 0 });
    open('/join/K7MPQ2', household);
    fireEvent.click(await screen.findByRole('button', { name: 'Join Ann’s household' }));
    fireEvent.click(screen.getByRole('radio', { name: /Start fresh/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Join and start fresh' }));
    await waitFor(() => expect(household.remote.join).toHaveBeenCalledWith('K7MPQ2', false));
  });

  it('joins straight away from a shared household, which keeps its items', async () => {
    const household = fakeHousehold();
    household.answerPreview({ ...preview, can_bring_items: false, leaving_shared: true });
    household.answerJoin({ status: 'joined', household_id: 'household-2', brought_items: 0 });
    open('/join/K7MPQ2', household);
    expect(await screen.findByText(/Its food stays there/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Join Ann’s household' }));
    await waitFor(() => expect(household.remote.join).toHaveBeenCalledWith('K7MPQ2', false));
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
  });

  it('explains an expired invite and offers to type another code', async () => {
    const household = fakeHousehold();
    household.answerPreview({ status: 'expired' });
    open('/join/K7MPQ2', household);
    expect(await screen.findByRole('alert')).toHaveTextContent('This invite has expired.');
    expect(screen.getByLabelText('Invite code')).toHaveValue('K7MPQ2');
    expect(screen.getByLabelText('Invite code')).toHaveAttribute('aria-invalid', 'true');
  });

  it('says how long to wait after too many guesses', async () => {
    const household = fakeHousehold();
    household.answerPreview({ status: 'rate_limited', retry_after_seconds: 1500 });
    open('/join/K7MPQ2', household);
    expect(await screen.findByRole('alert')).toHaveTextContent('Wait 25 minutes');
  });

  it('asks for a code when the link has a malformed one', async () => {
    const household = fakeHousehold();
    open('/join/OOPS', household);
    expect(await screen.findByRole('alert')).toHaveTextContent('6 letters and numbers');
    expect(household.remote.preview).not.toHaveBeenCalled();
  });

  it('closes to Home with Not now', async () => {
    const household = fakeHousehold();
    household.answerPreview(preview);
    open('/join/K7MPQ2', household);
    fireEvent.click(await screen.findByRole('button', { name: 'Not now' }));
    expect(window.location.pathname).toBe('/');
    expect(household.remote.join).not.toHaveBeenCalled();
  });
});

describe('Being removed', () => {
  it('tells the person which household they were removed from', async () => {
    open('/inventory', fakeHousehold());
    act(() => announceHouseholdChange({ removedFrom: 'Flat 3' }));
    expect(
      await screen.findByRole('alertdialog', { name: 'You were removed from Flat 3' }),
    ).toHaveTextContent('cleared from this phone');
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
