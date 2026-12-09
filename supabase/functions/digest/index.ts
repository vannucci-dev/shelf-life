// Edge function: /functions/v1/digest (tasks 15, 17 and 23, Req 5.1–5.3, 10.8, design §4.4)
//   POST from the `daily-digest` pg_cron job every 15 minutes, with the
//   secret from private.digest_config in `x-digest-secret`. Not for the app.
//   Each run also removes the stored photos of items deleted for good.
// JWT checks are off for this function (supabase/config.jsonc), since the
// caller is the database; due_digests() checks the secret instead.
import { createClient } from 'npm:@supabase/supabase-js@2.120.0';
import { readVapidKeys, sendPush } from '../_shared/webPush.ts';
import { BadSecretError, handleDigest, type DueDigest } from './handler.ts';
import type { CachedSuggestions } from './recipe.ts';

const keys = readVapidKeys((name) => Deno.env.get(name));
const admin = createClient(
  Deno.env.get('SUPABASE_URL')!,
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  { auth: { persistSession: false, autoRefreshToken: false } },
);

Deno.serve((req) =>
  handleDigest(req, {
    keys,
    async dueDigests(secret) {
      const { data, error } = await admin.rpc('due_digests', { p_secret: secret });
      if (error?.code === '42501') throw new BadSecretError();
      if (error) throw error;
      return (data ?? []) as DueDigest[];
    },
    async cachedSuggestions(householdIds) {
      // Older answers are for an inventory that has moved on; a fortnight is plenty.
      const since = new Date(Date.now() - 14 * 86_400_000).toISOString();
      const { data, error } = await admin
        .from('recipe_suggestions')
        .select('household_id, recipes, created_at')
        .in('household_id', householdIds)
        .gte('created_at', since)
        .order('created_at', { ascending: false });
      if (error) throw error;
      const byHousehold = new Map<string, CachedSuggestions[]>();
      for (const row of data ?? []) {
        byHousehold.set(row.household_id, [...(byHousehold.get(row.household_id) ?? []), row]);
      }
      return byHousehold;
    },
    async deleteSubscriptions(ids) {
      const { error } = await admin.from('push_subscriptions').delete().in('id', ids);
      if (error) console.error('could not delete expired subscriptions', error);
    },
    async orphanedPhotos(secret) {
      const { data, error } = await admin.rpc('orphaned_photos', { p_secret: secret });
      if (error) throw error;
      return (data ?? []) as string[];
    },
    async removePhotos(paths) {
      // Paths that are already gone are skipped by Storage, not an error.
      const { error } = await admin.storage.from('thumbnails').remove(paths);
      if (error) throw error;
    },
    async forgetPhotos(secret, paths) {
      const { error } = await admin.rpc('forget_photos', { p_secret: secret, p_paths: paths });
      if (error) throw error;
    },
    send: (k, subscription, payload) => sendPush(k, subscription, payload),
  }),
);
