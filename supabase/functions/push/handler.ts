// Request handling for the `push` edge function, kept free of Deno and Supabase
// so it can be tested with plain fakes.
import type {
  PushPayload,
  SendOutcome,
  StoredSubscription,
  VapidKeys,
} from '../_shared/webPush.ts';

export const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
};

export interface PushDeps {
  keys: VapidKeys | null;
  /** The signed-in user's id for a bearer token, or null. */
  userFor(token: string): Promise<string | null>;
  listSubscriptions(ownerId: string): Promise<(StoredSubscription & { id: string })[]>;
  deleteSubscriptions(ids: string[]): Promise<void>;
  send(
    keys: VapidKeys,
    subscription: StoredSubscription,
    payload: PushPayload,
  ): Promise<SendOutcome>;
}

export const TEST_MESSAGE: PushPayload = {
  title: 'Shelf Life',
  body: 'Notifications are working. Your daily reminder will look like this.',
  url: '/use-soon',
  tag: 'test',
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

/**
 * GET  returns the VAPID public key the browser subscribes with.
 * POST { "action": "test" } sends a test notification to every device of the
 *      signed-in user, and forgets devices the push service says are gone.
 */
export async function handlePush(req: Request, deps: PushDeps): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'GET' && req.method !== 'POST') {
    return json({ error: 'Method not allowed' }, 405);
  }

  const token = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '');
  const userId = token ? await deps.userFor(token) : null;
  if (!userId) return json({ error: 'Not signed in' }, 401);

  if (!deps.keys) {
    console.error('VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY are not set');
    return json({ error: 'Notifications are not set up' }, 503);
  }

  if (req.method === 'GET') return json({ publicKey: deps.keys.publicKey });

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return json({ error: 'Send JSON' }, 400);
  }
  if ((body as { action?: unknown } | null)?.action !== 'test') {
    return json({ error: 'Unknown action' }, 400);
  }

  const subscriptions = await deps.listSubscriptions(userId);
  const keys = deps.keys;
  const outcomes = await Promise.all(
    subscriptions.map(async (s) => ({ id: s.id, outcome: await deps.send(keys, s, TEST_MESSAGE) })),
  );
  const gone = outcomes.filter((o) => o.outcome === 'gone').map((o) => o.id);
  if (gone.length > 0) await deps.deleteSubscriptions(gone);

  const count = (outcome: SendOutcome) => outcomes.filter((o) => o.outcome === outcome).length;
  return json({ sent: count('sent'), gone: count('gone'), failed: count('failed') });
}
