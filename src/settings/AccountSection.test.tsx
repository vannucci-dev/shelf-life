import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { App } from '../App.tsx';
import type { AuthService } from '../auth/authService.ts';
import type { Repository } from '../db';
import { fakeAuth } from '../test/auth.ts';
import { testRepository } from '../test/repository.ts';

let repo: Repository;

beforeEach(() => {
  repo = testRepository();
});

function openSettings(auth: AuthService | null) {
  window.history.replaceState(null, '', '/settings');
  return render(<App repository={repo} auth={auth} />);
}

describe('Account settings', () => {
  it('explains that sign-in is not set up when the build has no backend', async () => {
    openSettings(null);
    expect(await screen.findByRole('heading', { name: 'Account' })).toBeInTheDocument();
    expect(screen.getByText(/Sign-in isn’t set up/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Email')).not.toBeInTheDocument();
  });

  it('signs in with the code from the email (Req 7.3)', async () => {
    const auth = fakeAuth();
    openSettings(auth);

    fireEvent.change(await screen.findByLabelText('Email'), {
      target: { value: ' me@example.com ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Email me a sign-in link' }));

    expect(await screen.findByText('me@example.com')).toBeInTheDocument();
    expect(auth.sendSignInEmail).toHaveBeenCalledWith('me@example.com');

    fireEvent.change(screen.getByLabelText('Code from the email'), {
      target: { value: '12-34 56' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByText(/Signed in as/)).toHaveTextContent(
      'Signed in as me@example.com',
    );
    expect(auth.verifyCode).toHaveBeenCalledWith('me@example.com', '123456');
  });

  it('checks the email and code before sending', async () => {
    const auth = fakeAuth();
    openSettings(auth);

    fireEvent.change(await screen.findByLabelText('Email'), { target: { value: 'not-an-email' } });
    fireEvent.click(screen.getByRole('button', { name: 'Email me a sign-in link' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Enter a valid email address.');
    expect(auth.sendSignInEmail).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'me@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Email me a sign-in link' }));
    fireEvent.change(await screen.findByLabelText('Code from the email'), {
      target: { value: '123' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Enter the 6-digit code');
    expect(auth.verifyCode).not.toHaveBeenCalled();
  });

  it('shows a wrong code as an error and stays on the code step', async () => {
    const auth = fakeAuth();
    openSettings(auth);
    fireEvent.change(await screen.findByLabelText('Email'), {
      target: { value: 'me@example.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Email me a sign-in link' }));
    fireEvent.change(await screen.findByLabelText('Code from the email'), {
      target: { value: '999999' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('That code is wrong');
    expect(screen.getByLabelText('Code from the email')).toBeInTheDocument();
  });

  it('signs out', async () => {
    const auth = fakeAuth({ id: 'user-1', email: 'me@example.com' });
    openSettings(auth);
    fireEvent.click(await screen.findByRole('button', { name: 'Sign out' }));
    expect(await screen.findByLabelText('Email')).toBeInTheDocument();
    expect(auth.signOut).toHaveBeenCalled();
  });

  it('deletes the account and everything on the device after confirming (Req 8.3)', async () => {
    await repo.items.create({ name: 'Milk', location: 'fridge' });
    const auth = fakeAuth({ id: 'user-1', email: 'me@example.com' });
    openSettings(auth);

    fireEvent.click(await screen.findByRole('button', { name: 'Delete account…' }));
    expect(screen.getByText(/can’t be undone/)).toBeInTheDocument();
    expect(auth.deleteAccount).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Yes, delete everything' }));

    expect(await screen.findByText('Your account and data have been deleted.')).toBeInTheDocument();
    expect(auth.deleteAccount).toHaveBeenCalledTimes(1);
    expect(await repo.items.listAll()).toEqual([]);
  });

  it('keeps local data when deleting the account fails', async () => {
    await repo.items.create({ name: 'Milk', location: 'fridge' });
    const auth = fakeAuth({ id: 'user-1', email: 'me@example.com' });
    auth.deleteAccount.mockRejectedValueOnce(new Error('Could not delete your account.'));
    openSettings(auth);

    fireEvent.click(await screen.findByRole('button', { name: 'Delete account…' }));
    fireEvent.click(screen.getByRole('button', { name: 'Yes, delete everything' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not delete your account.');
    await waitFor(async () => expect(await repo.items.listAll()).toHaveLength(1));
    expect(screen.getByText(/Signed in as/)).toBeInTheDocument();
  });

  it('can cancel account deletion', async () => {
    const auth = fakeAuth({ id: 'user-1', email: 'me@example.com' });
    openSettings(auth);
    fireEvent.click(await screen.findByRole('button', { name: 'Delete account…' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('button', { name: 'Delete account…' })).toBeInTheDocument();
    expect(auth.deleteAccount).not.toHaveBeenCalled();
  });
});

describe('Account settings when sign-in emails have no code', () => {
  it('asks the user to open the link and shows no code box', async () => {
    const auth = fakeAuth(null, { emailHasCode: false });
    openSettings(auth);

    fireEvent.change(await screen.findByLabelText('Email'), {
      target: { value: 'me@example.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Email me a sign-in link' }));

    expect(await screen.findByText(/Open the link in it on this device/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Code from the email')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Use a different email' }));
    expect(screen.getByLabelText('Email')).toBeInTheDocument();
  });

  describe('Google sign-in (task 19, Req 12)', () => {
    it('is not offered until the provider is switched on', async () => {
      openSettings(fakeAuth());
      expect(await screen.findByLabelText('Email')).toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: 'Continue with Google' }),
      ).not.toBeInTheDocument();
    });

    it('offers Google above the email form and returns to this page', async () => {
      const auth = fakeAuth(null, { google: true });
      openSettings(auth);
      fireEvent.click(await screen.findByRole('button', { name: 'Continue with Google' }));
      expect(auth.signInWithGoogle).toHaveBeenCalledWith('/settings');
      expect(await screen.findByRole('button', { name: 'Opening Google…' })).toBeDisabled();
      // The email code is still there for anyone without Google.
      expect(screen.getByRole('button', { name: 'Email me a sign-in link' })).toBeInTheDocument();
    });

    it('shows why the last Google sign-in failed', async () => {
      openSettings(
        fakeAuth(null, { google: true, redirectError: 'Google sign-in was cancelled.' }),
      );
      expect(await screen.findByRole('alert')).toHaveTextContent('Google sign-in was cancelled.');
    });

    it('lets the person try again if leaving for Google fails', async () => {
      const auth = fakeAuth(null, { google: true });
      auth.signInWithGoogle.mockRejectedValueOnce(new Error('Could not reach the server.'));
      openSettings(auth);
      fireEvent.click(await screen.findByRole('button', { name: 'Continue with Google' }));
      expect(await screen.findByRole('alert')).toHaveTextContent('Could not reach the server.');
      expect(screen.getByRole('button', { name: 'Continue with Google' })).toBeEnabled();
    });
  });
});
