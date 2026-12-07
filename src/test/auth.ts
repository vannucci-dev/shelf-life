import { vi } from 'vitest';
import type { AuthService, AuthUser } from '../auth/authService';

/** An in-memory AuthService. Accepts the code "123456" for any email that was sent one. */
export function fakeAuth(
  initial: AuthUser | null = null,
  {
    emailHasCode = true,
    google = false,
    redirectError = null as string | null,
  }: { emailHasCode?: boolean; google?: boolean; redirectError?: string | null } = {},
) {
  let user = initial;
  const listeners = new Set<(user: AuthUser | null) => void>();
  const sent = new Set<string>();
  const set = (next: AuthUser | null) => {
    user = next;
    listeners.forEach((l) => l(user));
  };

  const auth = {
    emailHasCode,
    currentUser: vi.fn(async () => user),
    onChange: vi.fn((listener: (user: AuthUser | null) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    }),
    sendSignInEmail: vi.fn(async (email: string) => {
      sent.add(email);
    }),
    verifyCode: vi.fn(async (email: string, code: string) => {
      if (!sent.has(email) || code !== '123456') throw new Error('That code is wrong');
      const next = { id: 'user-1', email };
      set(next);
      return next;
    }),
    googleAvailable: vi.fn(async () => google),
    signInWithGoogle: vi.fn(async (returnTo: string) => void returnTo),
    redirectError: vi.fn(async () => redirectError),
    signOut: vi.fn(async () => set(null)),
    deleteAccount: vi.fn(async () => set(null)),
  } satisfies AuthService;

  return auth;
}
