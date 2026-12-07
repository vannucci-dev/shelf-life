// Edge function: /functions/v1/digest (task 15, Req 5.1–5.3, design §4.4)
//   POST from the `daily-digest` pg_cron job every 15 minutes, with the
//   secret from private.digest_config in `x-digest-secret`. Not for the app.
// JWT checks are off for this function (supabase/config.jsonc), since the
// caller is the database; due_digests() checks the secret instead.
import { createClient } from 'npm:@supabase/supabase-js@2.120.0';
import { readVapidKeys, sendPush } from '../_shared/webPush.ts';
import { BadSecretError, handleDigest, type DueDigest } from './handler.ts';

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
    async deleteSubscriptions(ids) {
      const { error } = await admin.from('push_subscriptions').delete().in('id', ids);
      if (error) console.error('could not delete expired subscriptions', error);
    },
    send: (k, subscription, payload) => sendPush(k, subscription, payload),
  }),
);
