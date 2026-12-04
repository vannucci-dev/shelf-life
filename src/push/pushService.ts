import type { PushDevice } from './device';
import type { PushRemote } from './remote';

export type EnableResult =
  | { status: 'enabled' }
  | { status: 'denied' }
  | { status: 'needs_install' }
  | { status: 'unsupported' }
  | { status: 'error'; message: string };

/**
 * Turns on push for this device: asks permission, subscribes and stores the
 * subscription on the server. Call it straight from a tap. The public key is
 * fetched after the prompt, so nothing delays the permission request.
 */
export async function enablePush(device: PushDevice, remote: PushRemote): Promise<EnableResult> {
  const availability = device.availability();
  if (availability !== 'available') return { status: availability };

  const permission =
    device.permission() === 'granted' ? 'granted' : await device.requestPermission();
  if (permission !== 'granted') return { status: 'denied' };

  try {
    const subscription = await device.subscribe(await remote.publicKey());
    await remote.save(subscription);
    return { status: 'enabled' };
  } catch (e) {
    console.error('enabling push failed', e);
    return {
      status: 'error',
      message: e instanceof Error ? e.message : 'Could not turn on notifications',
    };
  }
}

/** Turns off push for this device, here and on the server. */
export async function disablePush(device: PushDevice, remote: PushRemote): Promise<void> {
  const endpoint = await device.unsubscribe();
  if (endpoint) await remote.remove(endpoint);
}

/**
 * Re-saves this device's subscription on start. Browsers can replace the
 * endpoint, and the device may now be signed in to another account.
 */
export async function refreshPush(device: PushDevice, remote: PushRemote): Promise<void> {
  if (device.availability() !== 'available' || device.permission() !== 'granted') return;
  const subscription = await device.current();
  if (subscription) await remote.save(subscription);
}
