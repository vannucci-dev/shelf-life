import { createClient, type SupabaseClient } from '@supabase/supabase-js';

let client: SupabaseClient | null | undefined;

/**
 * The app-wide Supabase client, shared by sign-in and sync, or `null` when this
 * build has no Supabase settings (local development without a backend, CI, the
 * E2E suite).
 */
export function getSupabaseClient(): SupabaseClient | null {
  if (client !== undefined) return client;
  const url = import.meta.env.VITE_SUPABASE_URL;
  const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
  client =
    url && key
      ? createClient(url, key, {
          auth: {
            persistSession: true,
            autoRefreshToken: true,
            detectSessionInUrl: true,
            // Google sign-in returns with a one-time code that only this device can
            // redeem (task 19). Magic links use it too, so a link opens on the device
            // that asked for it; the 6-digit code works anywhere.
            flowType: 'pkce',
          },
        })
      : null;
  return client;
}
