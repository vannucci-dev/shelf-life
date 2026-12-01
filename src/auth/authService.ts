import { createClient, type SupabaseClient } from '@supabase/supabase-js';

/**
 * Sign-in and account management (task 8, Req 7.3, 8.3), behind a small
 * interface so screens and tests don't depend on Supabase directly.
 *
 * Sign-in is passwordless: Supabase emails a magic link. With the custom email
 * templates in supabase/templates (which need custom SMTP on the hosted
 * project), the email also carries a 6-digit code. The code matters for an
 * installed PWA on iOS, whose storage is separate from Safari's: tapping the
 * link signs in Safari, not the app, so the user types the code instead.
 */

export interface AuthUser {
  id: string;
  email: string;
}

export interface AuthService {
  /** Whether sign-in emails include a 6-digit code the user can type in. */
  readonly emailHasCode: boolean;
  currentUser(): Promise<AuthUser | null>;
  /** Calls `onChange` whenever the user signs in or out. Returns an unsubscribe function. */
  onChange(onChange: (user: AuthUser | null) => void): () => void;
  sendSignInEmail(email: string): Promise<void>;
  verifyCode(email: string, code: string): Promise<AuthUser>;
  signOut(): Promise<void>;
  /** Deletes the account, every synced row and every stored file on the server. */
  deleteAccount(): Promise<void>;
}

export class AuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AuthError';
  }
}

interface SupabaseUserLike {
  id: string;
  email?: string | null;
}

function toAuthUser(user: SupabaseUserLike | null | undefined): AuthUser | null {
  return user ? { id: user.id, email: user.email ?? '' } : null;
}

/** Turns Supabase errors into short messages a person can act on. */
function friendly(error: { message?: string; status?: number; code?: string }): AuthError {
  const message = error.message ?? '';
  if (error.status === 429 || /rate limit/i.test(message)) {
    return new AuthError('Too many emails sent. Wait a minute and try again.');
  }
  if (/expired|invalid/i.test(message) && /otp|token|code/i.test(message)) {
    return new AuthError('That code is wrong or has expired. Request a new email.');
  }
  if (/fetch|network/i.test(message)) {
    return new AuthError('Could not reach the server. Check your connection.');
  }
  return new AuthError(message || 'Something went wrong. Please try again.');
}

export function createSupabaseAuthService(
  client: SupabaseClient,
  {
    emailHasCode = false,
    redirectTo = () => `${window.location.origin}/settings`,
  }: { emailHasCode?: boolean; redirectTo?: () => string } = {},
): AuthService {
  return {
    emailHasCode,

    async currentUser() {
      const { data } = await client.auth.getSession();
      return toAuthUser(data.session?.user);
    },

    onChange(onChange) {
      const { data } = client.auth.onAuthStateChange((_event, session) => {
        onChange(toAuthUser(session?.user));
      });
      return () => data.subscription.unsubscribe();
    },

    async sendSignInEmail(email) {
      const { error } = await client.auth.signInWithOtp({
        email: email.trim(),
        options: { emailRedirectTo: redirectTo(), shouldCreateUser: true },
      });
      if (error) throw friendly(error);
    },

    async verifyCode(email, code) {
      const { data, error } = await client.auth.verifyOtp({
        email: email.trim(),
        token: code.trim(),
        type: 'email',
      });
      if (error) throw friendly(error);
      const user = toAuthUser(data.user);
      if (!user) throw new AuthError('Sign-in did not complete. Request a new email.');
      return user;
    },

    async signOut() {
      // 'local' signs this device out even when offline.
      const { error } = await client.auth.signOut({ scope: 'local' });
      if (error) throw friendly(error);
    },

    async deleteAccount() {
      const { error } = await client.functions.invoke('delete-account', { method: 'POST' });
      if (error) {
        throw new AuthError('Could not delete your account. Check your connection and try again.');
      }
      await client.auth.signOut({ scope: 'local' });
    },
  };
}

let service: AuthService | null | undefined;

/**
 * The app-wide auth service, or `null` when this build has no Supabase
 * settings (local development without a backend, CI, the E2E suite).
 */
export function getAuthService(): AuthService | null {
  if (service !== undefined) return service;
  const url = import.meta.env.VITE_SUPABASE_URL;
  const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
  service =
    url && key
      ? createSupabaseAuthService(
          createClient(url, key, {
            auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
          }),
          { emailHasCode: import.meta.env.VITE_AUTH_EMAIL_CODE === 'true' },
        )
      : null;
  return service;
}
