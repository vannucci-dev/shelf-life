import type { SupabaseClient } from '@supabase/supabase-js';
import { getSupabaseClient } from '../supabase/client';

/**
 * Sign-in and account management (task 8, Req 7.3, 8.3), behind a small
 * interface so screens and tests don't depend on Supabase directly.
 *
 * Sign-in is passwordless: Supabase emails a magic link. With the custom email
 * templates in supabase/templates (which need custom SMTP on the hosted
 * project), the email also carries a 6-digit code. The code matters for an
 * installed PWA on iOS, whose storage is separate from Safari's: tapping the
 * link signs in Safari, not the app, so the user types the code instead.
 *
 * Google sign-in (task 19, Req 12) uses the redirect flow with PKCE, never a
 * popup: the app navigates in the same window to Google through Supabase, and
 * Supabase sends it back with a one-time `?code=` that supabase-js swaps for a
 * session. A same-window navigation keeps an installed iOS home-screen app in
 * its own window and storage, which a popup or new tab would not.
 */

export interface AuthUser {
  id: string;
  email: string;
  /** How they signed in: 'google', or 'email' for the emailed code. */
  provider?: string;
}

export interface AuthService {
  /** Whether sign-in emails include a 6-digit code the user can type in. */
  readonly emailHasCode: boolean;
  currentUser(): Promise<AuthUser | null>;
  /** Calls `onChange` whenever the user signs in or out. Returns an unsubscribe function. */
  onChange(onChange: (user: AuthUser | null) => void): () => void;
  sendSignInEmail(email: string): Promise<void>;
  verifyCode(email: string, code: string): Promise<AuthUser>;
  /** Whether the Google provider is switched on for this project. */
  googleAvailable(): Promise<boolean>;
  /**
   * Leaves the app for Google's sign-in page. The app reloads at `returnTo`
   * (a path on this site) once the person has chosen their account.
   */
  signInWithGoogle(returnTo: string): Promise<void>;
  /**
   * After coming back from Google: why sign-in failed, or `null` if it worked
   * or this page load wasn't a return from Google. Clears the leftover
   * parameters from the address bar.
   */
  redirectError(): Promise<string | null>;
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
  app_metadata?: { provider?: string };
}

function toAuthUser(user: SupabaseUserLike | null | undefined): AuthUser | null {
  if (!user) return null;
  const provider = user.app_metadata?.provider;
  return { id: user.id, email: user.email ?? '', ...(provider ? { provider } : {}) };
}

/** Turns Supabase errors into short messages a person can act on. */
function friendly(error: { message?: string; status?: number; code?: string }): AuthError {
  const message = error.message ?? '';
  if (error.status === 429 || /rate limit/i.test(message)) {
    return new AuthError('Too many emails sent. Wait a minute and try again.');
  }
  if (/expired|invalid/i.test(message) && /otp|token|code/i.test(message)) {
    return new AuthError('That code didn’t work. Check it or send a new one.');
  }
  if (/fetch|network/i.test(message)) {
    return new AuthError('Could not reach the server. Check your connection.');
  }
  return new AuthError(message || 'Something went wrong. Please try again.');
}

/** Query and hash parameters Supabase adds when it sends the browser back. */
const CALLBACK_PARAMS = ['code', 'sb_flow_id', 'error', 'error_code', 'error_description'];

function callbackParams(): URLSearchParams | null {
  const url = new URL(window.location.href);
  const hash = new URLSearchParams(url.hash.replace(/^#/, ''));
  const found = CALLBACK_PARAMS.some((p) => url.searchParams.has(p) || hash.has(p));
  return found ? new URLSearchParams([...url.searchParams, ...hash]) : null;
}

function clearCallbackParams() {
  const url = new URL(window.location.href);
  const hash = new URLSearchParams(url.hash.replace(/^#/, ''));
  for (const p of CALLBACK_PARAMS) {
    url.searchParams.delete(p);
    hash.delete(p);
  }
  url.hash = hash.toString();
  window.history.replaceState(window.history.state, '', url.toString());
}

/** Turns a failed return from Google into a message a person can act on. */
function googleFailure(params: URLSearchParams, error: { message?: string } | null): string {
  const reason = params.get('error_description') ?? error?.message ?? '';
  if (params.get('error') === 'access_denied' || /denied|cancel/i.test(reason)) {
    return 'Google sign-in was cancelled.';
  }
  if (/code verifier|code_verifier|flow state|pkce/i.test(reason)) {
    return 'Google sign-in finished in a different browser. Try again from here.';
  }
  return reason
    ? `Google sign-in didn’t work: ${reason}`
    : 'Google sign-in didn’t work. Please try again.';
}

export function createSupabaseAuthService(
  client: SupabaseClient,
  {
    emailHasCode = false,
    redirectTo = () => window.location.href.split('#')[0]!,
    settingsUrl,
    apiKey,
  }: {
    emailHasCode?: boolean;
    redirectTo?: () => string;
    /** `<project url>/auth/v1/settings`, which says which sign-in providers are on. */
    settingsUrl?: string;
    apiKey?: string;
  } = {},
): AuthService {
  let google: Promise<boolean> | undefined;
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

    googleAvailable() {
      if (!settingsUrl) return Promise.resolve(false);
      google ??= fetch(settingsUrl, { headers: apiKey ? { apikey: apiKey } : {} })
        .then((r) => (r.ok ? r.json() : null))
        .then((s: { external?: { google?: boolean } } | null) => s?.external?.google === true)
        .catch(() => {
          google = undefined; // Offline: ask again next time.
          return false;
        });
      return google;
    },

    async signInWithGoogle(returnTo) {
      const { error } = await client.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: new URL(returnTo, window.location.origin).toString(),
          // Always show the account chooser, so a shared phone can pick the right person.
          queryParams: { prompt: 'select_account' },
        },
      });
      if (error) throw friendly(error);
    },

    async redirectError() {
      const params = callbackParams();
      if (!params) return null;
      const { error } = await client.auth.initialize();
      const { data } = await client.auth.getSession();
      const failed = error || params.has('error') || params.has('error_description');
      clearCallbackParams();
      if (!failed && data.session) return null;
      return googleFailure(params, error);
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

/** The app-wide auth service, or `null` when this build has no Supabase settings. */
export function getAuthService(): AuthService | null {
  if (service !== undefined) return service;
  const client = getSupabaseClient();
  service = client
    ? createSupabaseAuthService(client, {
        emailHasCode: import.meta.env.VITE_AUTH_EMAIL_CODE === 'true',
        settingsUrl: `${import.meta.env.VITE_SUPABASE_URL}/auth/v1/settings`,
        apiKey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
      })
    : null;
  return service;
}
