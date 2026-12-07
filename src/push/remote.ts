import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { getSupabaseClient } from '../supabase/client';
import type { DeviceSubscription } from './device';

/** Our `push` edge function and `push_subscriptions` table (task 14). */
export interface PushRemote {
  /** The VAPID public key devices subscribe with. */
  publicKey(): Promise<string>;
  /** Stores this device for the signed-in user, taking it over from any other account. */
  save(subscription: DeviceSubscription): Promise<void>;
  remove(endpoint: string): Promise<void>;
  /** Sends a test notification to every device of the signed-in user. */
  sendTest(): Promise<{ sent: number; failed: number }>;
}

/** The device's IANA time zone, e.g. "Europe/London", if the browser knows it. */
export function deviceTimeZone(): string | null {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    return null;
  }
}

const keyResponse = z.object({ publicKey: z.string().min(80) });
const testResponse = z.object({ sent: z.number(), failed: z.number() });

async function errorMessage(error: unknown, fallback: string): Promise<string> {
  const response = (error as { context?: Response }).context;
  if (response && typeof response.json === 'function') {
    try {
      const body = (await response.clone().json()) as { error?: unknown };
      if (typeof body.error === 'string') return body.error;
    } catch {
      // Not JSON; use the fallback.
    }
  }
  return fallback;
}

export function createSupabasePushRemote(client: SupabaseClient): PushRemote {
  let key: Promise<string> | undefined;
  return {
    publicKey() {
      key ??= (async () => {
        const { data, error } = await client.functions.invoke<unknown>('push', { method: 'GET' });
        if (error) throw new Error(await errorMessage(error, 'Could not reach the server'));
        return keyResponse.parse(data).publicKey;
      })();
      // Let a failed fetch be retried.
      key.catch(() => (key = undefined));
      return key;
    },
    async save(subscription) {
      const { error } = await client.rpc('save_push_subscription', {
        p_endpoint: subscription.endpoint,
        p_p256dh: subscription.p256dh,
        p_auth: subscription.auth,
        p_user_agent: navigator.userAgent,
        // The daily digest goes out at the chosen time in this zone (task 15).
        p_time_zone: deviceTimeZone(),
      });
      if (error) throw new Error('Could not save this device for notifications');
    },
    async remove(endpoint) {
      const { error } = await client.from('push_subscriptions').delete().eq('endpoint', endpoint);
      if (error) throw new Error('Could not remove this device from notifications');
    },
    async sendTest() {
      const { data, error } = await client.functions.invoke<unknown>('push', {
        method: 'POST',
        body: { action: 'test' },
      });
      if (error) throw new Error(await errorMessage(error, 'Could not send a test notification'));
      return testResponse.parse(data);
    },
  };
}

let remote: PushRemote | null | undefined;

/** The app-wide push remote, or `null` when this build has no Supabase settings. */
export function getPushRemote(): PushRemote | null {
  if (remote !== undefined) return remote;
  const client = getSupabaseClient();
  remote = client ? createSupabasePushRemote(client) : null;
  return remote;
}
