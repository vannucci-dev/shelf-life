import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { App } from '../App.tsx';
import type { AuthService } from '../auth/authService.ts';
import type { Repository } from '../db';
import { fakeAuth } from '../test/auth.ts';
import { fakeHousehold } from '../test/household.ts';
import { testRepository } from '../test/repository.ts';

/** Settings → Account (Account and DeleteAccount boards; Req 8.3, 11.7, 11.14). */

const USER = { id: 'user-1', email: 'me@example.com', provider: 'google' };
const BEN = {
  user_id: 'user-2',
  name: 'Ben',
  role: 'member' as const,
  joined_at: '2026-12-02T09:00:00Z',
  is_me: false,
};
let repo: Repository;

beforeEach(() => {
  repo = testRepository();
});

function openAccount(
  auth: AuthService = fakeAuth(USER),
  household = fakeHousehold(),
  path = '/settings/account',
) {
  window.history.replaceState(null, '', path);
  render(<App repository={repo} auth={auth} sync={null} household={household.remote} />);
  return { auth, household };
}

describe('Account', () => {
  it('opens from Settings with the name, how you signed in and the email', async () => {
    openAccount(undefined, undefined, '/settings');
    fireEvent.click(await screen.findByRole('button', { name: /Account.*Lorenzo/ }));
    expect(window.location.pathname).toBe('/settings/account');
    const name = await screen.findByLabelText('Your name');
    await waitFor(() => expect(name).toHaveValue('Lorenzo'));
    expect(screen.getByText('Signed in with').nextSibling).toHaveTextContent('Google');
    expect(screen.getByText('me@example.com')).toBeInTheDocument();
  });

  it('sends a signed-out person to sign in from Settings', async () => {
    openAccount(fakeAuth(), undefined, '/settings');
    fireEvent.click(await screen.findByRole('button', { name: /Account.*Not signed in/ }));
    expect(window.location.pathname + window.location.search).toBe('/sign-in?next=%2Fsettings');
  });

  it('saves the name others see when you leave the field (Req 11.14)', async () => {
    const { household } = openAccount();
    const input = await screen.findByLabelText('Your name');
    await waitFor(() => expect(input).toHaveValue('Lorenzo'));
    fireEvent.change(input, { target: { value: '  Enzo  ' } });
    fireEvent.blur(input);
    await waitFor(() => expect(household.remote.setDisplayName).toHaveBeenCalledWith('Enzo'));
    expect(await screen.findByText('Saved')).toBeInTheDocument();
    expect(input).toHaveValue('Enzo');
  });

  it('refuses a name over 40 characters', async () => {
    const { household } = openAccount();
    const input = await screen.findByLabelText('Your name');
    await waitFor(() => expect(input).toHaveValue('Lorenzo'));
    fireEvent.change(input, { target: { value: 'x'.repeat(41) } });
    fireEvent.submit(input);
    expect(await screen.findByRole('alert')).toHaveTextContent('up to 40 characters');
    expect(household.remote.setDisplayName).not.toHaveBeenCalled();
  });

  it('signs out back to Settings', async () => {
    const { auth } = openAccount();
    fireEvent.click(await screen.findByRole('button', { name: 'Sign out' }));
    await waitFor(() => expect(auth.signOut).toHaveBeenCalled());
    expect(
      await screen.findByText('Signed out. Your food stays on this phone.'),
    ).toBeInTheDocument();
    expect(window.location.pathname).toBe('/settings');
  });

  it('explains what deleting does to the household, then deletes everything (Req 8.3, 11.7)', async () => {
    await repo.items.create({ name: 'Milk', location: 'fridge' });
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
    const { auth } = openAccount(undefined, household);
    await waitFor(() => expect(screen.getByLabelText('Your name')).toHaveValue('Lorenzo'));

    fireEvent.click(screen.getByRole('button', { name: 'Delete account' }));
    const sheet = screen.getByRole('alertdialog', { name: 'Delete your account?' });
    expect(sheet).toHaveTextContent(
      'Flat 3 keeps its food and saved recipes. Ben becomes the owner.',
    );
    expect(sheet).toHaveTextContent('can’t be undone');
    expect(auth.deleteAccount).not.toHaveBeenCalled();

    fireEvent.click(within(sheet).getByRole('button', { name: 'Delete my account' }));
    expect(await screen.findByText('Your account and data have been deleted.')).toBeInTheDocument();
    expect(auth.deleteAccount).toHaveBeenCalledTimes(1);
    expect(await repo.items.listAll()).toEqual([]);
    expect(window.location.pathname).toBe('/settings');
  });

  it('says the household goes too when you are its only member', async () => {
    openAccount();
    await waitFor(() => expect(screen.getByLabelText('Your name')).toHaveValue('Lorenzo'));
    fireEvent.click(screen.getByRole('button', { name: 'Delete account' }));
    expect(screen.getByRole('alertdialog')).toHaveTextContent(
      'You’re the only member, so Flat 3 and all its food are deleted too.',
    );
  });

  it('keeps local data when deleting the account fails', async () => {
    await repo.items.create({ name: 'Milk', location: 'fridge' });
    const auth = fakeAuth(USER);
    auth.deleteAccount.mockRejectedValueOnce(new Error('Could not delete your account.'));
    openAccount(auth);
    fireEvent.click(await screen.findByRole('button', { name: 'Delete account' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete my account' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not delete your account.');
    await waitFor(async () => expect(await repo.items.listAll()).toHaveLength(1));
  });

  it('can cancel account deletion', async () => {
    const { auth } = openAccount();
    fireEvent.click(await screen.findByRole('button', { name: 'Delete account' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(auth.deleteAccount).not.toHaveBeenCalled();
  });
});
