import { vi } from 'vitest';
import type {
  DeviceSubscription,
  PushAvailability,
  PushDevice,
  PushPermission,
} from '../push/device';
import type { PushRemote } from '../push/remote';

export const PUBLIC_KEY = 'B'.repeat(87);

/** A browser that can subscribe, with the permission prompt answered by `answer`. */
export function fakePushDevice({
  availability = 'available' as PushAvailability,
  permission = 'default' as PushPermission,
  answer = 'granted' as PushPermission,
  subscribed = false,
} = {}) {
  let current: DeviceSubscription | null = subscribed
    ? { endpoint: 'https://web.push.apple.com/device', p256dh: 'p256', auth: 'auth' }
    : null;
  let state = permission;
  const device = {
    availability: vi.fn(() => availability),
    permission: vi.fn(() => state),
    requestPermission: vi.fn(async () => {
      state = answer;
      return answer;
    }),
    current: vi.fn(async () => current),
    subscribe: vi.fn(async () => {
      current = { endpoint: 'https://web.push.apple.com/device', p256dh: 'p256', auth: 'auth' };
      return current;
    }),
    unsubscribe: vi.fn(async () => {
      const endpoint = current?.endpoint ?? null;
      current = null;
      return endpoint;
    }),
  } satisfies PushDevice;
  return device;
}

export function fakePushRemote() {
  return {
    publicKey: vi.fn(async () => PUBLIC_KEY),
    save: vi.fn(async () => {}),
    remove: vi.fn(async () => {}),
    sendTest: vi.fn(async () => ({ sent: 1, failed: 0 })),
  } satisfies PushRemote;
}
