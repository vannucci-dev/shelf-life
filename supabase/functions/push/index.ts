// Edge function: /functions/v1/push (task 14, Req 5.2)
//   GET   the VAPID public key, for subscribing a device
//   POST  { "action": "test" } sends a test notification to the caller's devices
// Signed-in users only. Configuration (Supabase secrets, created by the deploy
// workflow when missing): VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, optional VAPID_SUBJECT.
import { createClient } from 'npm:@supabase/supabase-js@2.120.0';
import { readVapidKeys, sendPush } from '../_shared/webPush.ts';
import { handlePush } from './handler.ts';

const keys = readVapidKeys((name) => Deno.env.get(name));
const admin = createClient(
  Deno.env.get('SUPABASE_URL')!,
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  {
    auth: { persistSession: false, autoRefreshToken: false },
  },
);

Deno.serve((req) =>
  handlePush(req, {
    keys,
    async userFor(token) {
      const { data, error } = await admin.auth.getUser(token);
      return error || !data.user ? null : data.user.id;
    },
    async listSubscriptions(ownerId) {
      const { data, error } = await admin
        .from('push_subscriptions')
        .select('id, endpoint, p256dh, auth')
        .eq('owner_id', ownerId)
        .limit(20);
      if (error) throw error;
      return data;
    },
    async deleteSubscriptions(ids) {
      const { error } = await admin.from('push_subscriptions').delete().in('id', ids);
      if (error) console.error('could not delete expired subscriptions', error);
    },
    send: (k, subscription, payload) => sendPush(k, subscription, payload),
  }),
);
