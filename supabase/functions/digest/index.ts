// Edge function: /functions/v1/digest (tasks 15 and 17, Req 5.1–5.3, 10.8, design §4.4)
//   POST from the `daily-digest` pg_cron job every 15 minutes, with the
//   secret from private.digest_config in `x-digest-secret`. Not for the app.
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
    async cachedSuggestions(ownerIds) {
      // Older answers are for an inventory that has moved on; a fortnight is plenty.
      const since = new Date(Date.now() - 14 * 86_400_000).toISOString();
      const { data, error } = await admin
        .from('recipe_suggestions')
        .select('owner_id, recipes, created_at')
        .in('owner_id', ownerIds)
        .gte('created_at', since)
        .order('created_at', { ascending: false });
      if (error) throw error;
      const byOwner = new Map<string, CachedSuggestions[]>();
      for (const row of data ?? []) {
        byOwner.set(row.owner_id, [...(byOwner.get(row.owner_id) ?? []), row]);
      }
      return byOwner;
    },
    async deleteSubscriptions(ids) {
      const { error } = await admin.from('push_subscriptions').delete().in('id', ids);
      if (error) console.error('could not delete expired subscriptions', error);
    },
    send: (k, subscription, payload) => sendPush(k, subscription, payload),
  }),
);
