import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App.tsx';
import type { AuthService } from './authService.ts';
import { fakeAuth } from '../test/auth.ts';
import { fakeHousehold } from '../test/household.ts';
import { testRepository } from '../test/repository.ts';

/** Sign in (SignIn, SignInCode and DisplayName boards; Req 7.3, 11.14, 12). */

function openSignIn(
  auth: AuthService | null,
  path = '/sign-in?next=%2Fsettings',
  household: ReturnType<typeof fakeHousehold> | null = fakeHousehold(),
) {
  window.history.replaceState(null, '', path);
  return render(
    <App
      repository={testRepository()}
      auth={auth}
      sync={null}
      household={household ? household.remote : null}
    />,
  );
}

async function sendCode(email = 'me@example.com') {
  fireEvent.change(await screen.findByLabelText('Email'), { target: { value: ` ${email} ` } });
  fireEvent.click(screen.getByRole('button', { name: 'Email me a code' }));
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Sign in', () => {
  it('explains that sign-in is not set up when the build has no backend', async () => {
    openSignIn(null);
    expect(await screen.findByText(/Sign-in isn’t set up/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Email')).not.toBeInTheDocument();
  });

  it('signs in with the emailed code, asks for a name, then goes back (Req 7.3, 11.14)', async () => {
    const auth = fakeAuth();
    const household = fakeHousehold();
    openSignIn(auth, '/sign-in?next=%2Fsettings', household);

    await sendCode();
    expect(await screen.findByRole('heading', { name: 'Check your email' })).toBeInTheDocument();
    expect(screen.getByText('me@example.com')).toBeInTheDocument();
    expect(auth.sendSignInEmail).toHaveBeenCalledWith('me@example.com');

    fireEvent.change(screen.getByLabelText('Code'), { target: { value: '12-34 56' } });
    expect(screen.getByLabelText('Code')).toHaveValue('123456');
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(auth.verifyCode).toHaveBeenCalledWith('me@example.com', '123456');

    const name = await screen.findByLabelText('Your name');
    expect(screen.getByRole('heading', { name: 'What should we call you?' })).toBeInTheDocument();
    await waitFor(() => expect(name).toHaveValue('Lorenzo'));
    fireEvent.change(name, { target: { value: '  Enzo ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));

    await waitFor(() => expect(household.remote.setDisplayName).toHaveBeenCalledWith('Enzo'));
    await waitFor(() => expect(window.location.pathname).toBe('/settings'));
    expect(window.location.search).toBe('');
  });

  it('keeps the name it was given without saving it again', async () => {
    const household = fakeHousehold();
    openSignIn(
      fakeAuth({ id: 'user-1', email: 'me@example.com' }),
      '/sign-in?next=%2Fjoin%2FK7MPQ2',
      household,
    );
    await waitFor(() => expect(screen.getByLabelText('Your name')).toHaveValue('Lorenzo'));
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await waitFor(() => expect(window.location.pathname).toBe('/join/K7MPQ2'));
    expect(household.remote.setDisplayName).not.toHaveBeenCalled();
  });

  it('skips the name without households', async () => {
    openSignIn(
      fakeAuth({ id: 'user-1', email: 'me@example.com' }),
      '/sign-in?next=%2Finventory',
      null,
    );
    await waitFor(() => expect(window.location.pathname).toBe('/inventory'));
  });

  it('checks the email and code before sending', async () => {
    const auth = fakeAuth();
    openSignIn(auth);
    await sendCode('not-an-email');
    expect(await screen.findByRole('alert')).toHaveTextContent('Enter a valid email address.');
    expect(auth.sendSignInEmail).not.toHaveBeenCalled();

    await sendCode();
    fireEvent.change(await screen.findByLabelText('Code'), { target: { value: '123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Enter the 6-digit code');
    expect(auth.verifyCode).not.toHaveBeenCalled();
  });

  it('shows a wrong code in red and stays on the code step', async () => {
    const auth = fakeAuth();
    openSignIn(auth);
    await sendCode();
    fireEvent.change(await screen.findByLabelText('Code'), { target: { value: '999999' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('That code is wrong');
    expect(screen.getByLabelText('Code')).toHaveAttribute('aria-invalid', 'true');
  });

  it('sends a new code, or goes back for a different email', async () => {
    const auth = fakeAuth();
    openSignIn(auth);
    await sendCode();
    fireEvent.click(await screen.findByRole('button', { name: 'Send a new code' }));
    expect(await screen.findByText('A new code is on its way.')).toBeInTheDocument();
    expect(auth.sendSignInEmail).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole('button', { name: 'Different email' }));
    expect(await screen.findByLabelText('Email')).toBeInTheDocument();
  });

  it('asks to open the link when emails have no code', async () => {
    openSignIn(fakeAuth(null, { emailHasCode: false }));
    fireEvent.change(await screen.findByLabelText('Email'), {
      target: { value: 'me@example.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Email me a link' }));
    expect(await screen.findByText(/Open it on this phone/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Code')).not.toBeInTheDocument();
  });

  it('closes back to where it was opened from', async () => {
    openSignIn(fakeAuth());
    fireEvent.click(await screen.findByRole('button', { name: 'Close' }));
    expect(window.location.pathname).toBe('/settings');
  });

  describe('Google (task 19, Req 12)', () => {
    it('is not offered until the provider is switched on', async () => {
      openSignIn(fakeAuth());
      expect(await screen.findByLabelText('Email')).toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: 'Continue with Google' }),
      ).not.toBeInTheDocument();
    });

    it('offers Google above the email and comes back to this page, next and all', async () => {
      const auth = fakeAuth(null, { google: true });
      openSignIn(auth, '/sign-in?next=%2Fjoin%2FK7MPQ2');
      expect(await screen.findByText(/You’ve been invited to a household/)).toBeInTheDocument();
      fireEvent.click(await screen.findByRole('button', { name: 'Continue with Google' }));
      expect(auth.signInWithGoogle).toHaveBeenCalledWith('/sign-in?next=%2Fjoin%2FK7MPQ2');
      expect(await screen.findByRole('button', { name: 'Opening Google…' })).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Email me a code' })).toBeInTheDocument();
    });

    it('shows why the last Google sign-in failed', async () => {
      openSignIn(fakeAuth(null, { google: true, redirectError: 'Google sign-in was cancelled.' }));
      expect(await screen.findByRole('alert')).toHaveTextContent('Google sign-in was cancelled.');
    });

    it('lets the person try again if leaving for Google fails', async () => {
      const auth = fakeAuth(null, { google: true });
      auth.signInWithGoogle.mockRejectedValueOnce(new Error('Could not reach the server.'));
      openSignIn(auth);
      fireEvent.click(await screen.findByRole('button', { name: 'Continue with Google' }));
      expect(await screen.findByRole('alert')).toHaveTextContent('Could not reach the server.');
      expect(screen.getByRole('button', { name: 'Continue with Google' })).toBeEnabled();
    });
  });
});
