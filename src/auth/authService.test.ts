import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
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
      'wrong or has expired',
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
});
