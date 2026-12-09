// Request handling for the `digest` edge function (tasks 15, 17 and 23), kept
// free of Deno and Supabase so it can be tested with plain fakes.
import type {
  PushPayload,
  SendOutcome,
  StoredSubscription,
  VapidKeys,
} from '../_shared/webPush.ts';
import { digestMessage, isExpired, type DigestItem } from './message.ts';
import { pickDigestRecipe, type CachedSuggestions } from './recipe.ts';

/** One row of `due_digests()`: a user to notify now, already marked as sent. */
export interface DueDigest {
  owner_id: string;
  /** The user's household: the items listed are the household's. */
  household_id: string;
  digest_date: string;
  items: DigestItem[] | null;
  item_count: number;
  subscriptions: (StoredSubscription & { id: string })[] | null;
}

export class BadSecretError extends Error {}

export interface DigestDeps {
  keys: VapidKeys | null;
  /** Calls `due_digests()`. Throws BadSecretError when the database refuses the secret. */
  dueDigests(secret: string): Promise<DueDigest[]>;
  /** Each household's cached recipe suggestions, newest first. */
  cachedSuggestions(householdIds: string[]): Promise<Map<string, CachedSuggestions[]>>;
  deleteSubscriptions(ids: string[]): Promise<void>;
  /** Calls `orphaned_photos()`: stored photos of items deleted for good. */
  orphanedPhotos(secret: string): Promise<string[]>;
  /** Removes files from the thumbnails bucket. */
  removePhotos(paths: string[]): Promise<void>;
  /** Calls `forget_photos()` once the files are gone. */
  forgetPhotos(secret: string, paths: string[]): Promise<void>;
  send(
    keys: VapidKeys,
    subscription: StoredSubscription,
    payload: PushPayload,
  ): Promise<SendOutcome>;
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

/**
 * Removes the stored photos of deleted items (task 23). Housekeeping that
 * rides on the digest's 15-minute schedule; a failure is retried next run.
 */
async function removeOrphanedPhotos(secret: string, deps: DigestDeps): Promise<number> {
  try {
    const paths = await deps.orphanedPhotos(secret);
    if (paths.length === 0) return 0;
    await deps.removePhotos(paths);
    await deps.forgetPhotos(secret, paths);
    return paths.length;
  } catch (e) {
    console.error('could not remove orphaned photos', e);
    return 0;
  }
}

/**
 * POST from the cron job, with the secret in `x-digest-secret`. Sends each due
 * user one notification on every device, forgets devices that are gone, and
 * then removes photos nobody's items point to any more.
 */
export async function handleDigest(req: Request, deps: DigestDeps): Promise<Response> {
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  const secret = req.headers.get('x-digest-secret');
  if (!secret) return json({ error: 'Forbidden' }, 401);

  if (!deps.keys) {
    console.error('VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY are not set');
    return json({ error: 'Notifications are not set up' }, 503);
  }
  const keys = deps.keys;

  let due: DueDigest[];
  try {
    due = await deps.dueDigests(secret);
  } catch (e) {
    if (e instanceof BadSecretError) return json({ error: 'Forbidden' }, 401);
    console.error('could not read due digests', e);
    return json({ error: 'Could not read due digests' }, 500);
  }

  // A recipe idea is a bonus: if the cache can't be read, the digest still goes out.
  let cached = new Map<string, CachedSuggestions[]>();
  if (due.length > 0) {
    try {
      cached = await deps.cachedSuggestions([...new Set(due.map((d) => d.household_id))]);
    } catch (e) {
      console.error('could not read cached recipes', e);
    }
  }

  const totals = { users: due.length, sent: 0, gone: 0, failed: 0, recipes: 0, photos: 0 };
  const gone: string[] = [];
  await Promise.all(
    due.map(async (digest) => {
      const items = digest.items ?? [];
      const recipe = pickDigestRecipe(
        cached.get(digest.household_id) ?? [],
        items.flatMap((i) => (i.id ? [i.id] : [])),
        items.flatMap((i) => (i.id && isExpired(i, digest.digest_date) ? [i.id] : [])),
      );
      if (recipe) totals.recipes += 1;
      const payload = digestMessage(items, digest.item_count, digest.digest_date, recipe);
      await Promise.all(
        (digest.subscriptions ?? []).map(async (s) => {
          const outcome = await deps.send(keys, s, payload);
          totals[outcome] += 1;
          if (outcome === 'gone') gone.push(s.id);
        }),
      );
    }),
  );
  if (gone.length > 0) await deps.deleteSubscriptions(gone);
  totals.photos = await removeOrphanedPhotos(secret, deps);

  console.log('daily digest run', totals);
  return json(totals);
}
