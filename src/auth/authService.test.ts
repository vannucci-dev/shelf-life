import type { SupabaseClient } from '@supabase/supabase-js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSupabaseAuthService } from './authService';

/** Just the parts of the Supabase client the service touches. */
function fakeClient(overrides: Record<string, unknown> = {}) {
  const auth = {
    getSession: vi.fn(async () => ({
      data: { session: { user: { id: 'u1', email: 'me@example.com' } } },
    })),
    onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: vi.fn() } } })),
    signInWithOtp: vi.fn(async () => ({ data: {}, error: null })),
    verifyOtp: vi.fn(async () => ({
      data: { user: { id: 'u1', email: 'me@example.com' } },
      error: null,
    })),
    signOut: vi.fn(async () => ({ error: null })),
    signInWithOAuth: vi.fn(async () => ({ data: {}, error: null })),
    initialize: vi.fn(async () => ({ error: null })),
    ...overrides,
  };
  const functions = { invoke: vi.fn(async () => ({ data: { deleted: true }, error: null })) };
  return { auth, functions, client: { auth, functions } as unknown as SupabaseClient };
}

describe('createSupabaseAuthService', () => {
  it('reads the current user from the stored session', async () => {
    const { client } = fakeClient();
    const service = createSupabaseAuthService(client);
    expect(await service.currentUser()).toEqual({ id: 'u1', email: 'me@example.com' });
  });

  it('sends a magic link that returns to Settings', async () => {
    const { client, auth } = fakeClient();
    const service = createSupabaseAuthService(client, {
      redirectTo: () => 'https://app.test/settings',
    });
    await service.sendSignInEmail(' me@example.com ');
    expect(auth.signInWithOtp).toHaveBeenCalledWith({
      email: 'me@example.com',
      options: { emailRedirectTo: 'https://app.test/settings', shouldCreateUser: true },
    });
  });

  it('verifies the emailed code', async () => {
    const { client, auth } = fakeClient();
    const user = await createSupabaseAuthService(client).verifyCode('me@example.com', ' 123456 ');
    expect(user).toEqual({ id: 'u1', email: 'me@example.com' });
    expect(auth.verifyOtp).toHaveBeenCalledWith({
      email: 'me@example.com',
      token: '123456',
      type: 'email',
    });
  });

  it('turns rate limits and bad codes into plain messages', async () => {
    const { client } = fakeClient({
      signInWithOtp: vi.fn(async () => ({
        error: { message: 'email rate limit exceeded', status: 429 },
      })),
      verifyOtp: vi.fn(async () => ({
        data: { user: null },
        error: { message: 'Token has expired or is invalid', status: 403 },
      })),
    });
    const service = createSupabaseAuthService(client);
    await expect(service.sendSignInEmail('me@example.com')).rejects.toThrow('Too many emails');
    await expect(service.verifyCode('me@example.com', '000000')).rejects.toThrow(
      'That code didn’t work',
    );
  });

  it('deletes the account through the edge function, then signs out locally', async () => {
    const { client, auth, functions } = fakeClient();
    await createSupabaseAuthService(client).deleteAccount();
    expect(functions.invoke).toHaveBeenCalledWith('delete-account', { method: 'POST' });
    expect(auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
  });

  it('stays signed in when account deletion fails', async () => {
    const { client, auth, functions } = fakeClient();
    functions.invoke.mockResolvedValueOnce({ data: null, error: new Error('500') } as never);
    await expect(createSupabaseAuthService(client).deleteAccount()).rejects.toThrow(
      'Could not delete your account',
    );
    expect(auth.signOut).not.toHaveBeenCalled();
  });

  describe('Google sign-in (task 19)', () => {
    afterEach(() => {
      window.history.replaceState(null, '', '/');
      vi.unstubAllGlobals();
    });

    it('redirects in the same window and comes back to the given path', async () => {
      const { client, auth } = fakeClient();
      await createSupabaseAuthService(client).signInWithGoogle('/join/ABC123');
      expect(auth.signInWithOAuth).toHaveBeenCalledWith({
        provider: 'google',
        options: {
          redirectTo: `${window.location.origin}/join/ABC123`,
          queryParams: { prompt: 'select_account' },
        },
      });
    });

    it('asks the project whether Google is switched on, once', async () => {
      const fetch = vi.fn(async () => Response.json({ external: { google: true, email: true } }));
      vi.stubGlobal('fetch', fetch);
      const service = createSupabaseAuthService(fakeClient().client, {
        settingsUrl: 'https://p.test/auth/v1/settings',
        apiKey: 'pk',
      });
      expect(await service.googleAvailable()).toBe(true);
      expect(await service.googleAvailable()).toBe(true);
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(fetch).toHaveBeenCalledWith('https://p.test/auth/v1/settings', {
        headers: { apikey: 'pk' },
      });
    });

    it('hides Google when it is off or the settings can’t be read', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => Response.json({ external: { google: false } })),
      );
      const opts = { settingsUrl: 'https://p.test/auth/v1/settings' };
      expect(await createSupabaseAuthService(fakeClient().client, opts).googleAvailable()).toBe(
        false,
      );
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => Promise.reject(new TypeError('Failed to fetch'))),
      );
      expect(await createSupabaseAuthService(fakeClient().client, opts).googleAvailable()).toBe(
        false,
      );
      expect(await createSupabaseAuthService(fakeClient().client).googleAvailable()).toBe(false);
    });

    it('reports nothing on an ordinary page load', async () => {
      const { client, auth } = fakeClient();
      expect(await createSupabaseAuthService(client).redirectError()).toBeNull();
      expect(auth.initialize).not.toHaveBeenCalled();
    });

    it('reports nothing after a successful return, and tidies the address', async () => {
      window.history.replaceState(null, '', '/settings?code=abc&tab=1');
      const { client } = fakeClient();
      expect(await createSupabaseAuthService(client).redirectError()).toBeNull();
      expect(window.location.pathname + window.location.search).toBe('/settings?tab=1');
    });

    it('explains a cancelled sign-in', async () => {
      window.history.replaceState(
        null,
        '',
        '/settings?error=access_denied&error_description=The+user+denied+the+request',
      );
      const { client } = fakeClient({
        getSession: vi.fn(async () => ({ data: { session: null } })),
      });
      expect(await createSupabaseAuthService(client).redirectError()).toBe(
        'Google sign-in was cancelled.',
      );
      expect(window.location.search).toBe('');
    });

    it('explains a return that landed in another browser', async () => {
      window.history.replaceState(null, '', '/settings?code=abc');
      const { client } = fakeClient({
        getSession: vi.fn(async () => ({ data: { session: null } })),
        initialize: vi.fn(async () => ({
          error: { message: 'PKCE code verifier not found in storage.' },
        })),
      });
      expect(await createSupabaseAuthService(client).redirectError()).toMatch('different browser');
    });
  });
});
