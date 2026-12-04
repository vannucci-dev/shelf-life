import { describe, expect, it, vi } from 'vitest';
import { fakePushDevice, fakePushRemote, PUBLIC_KEY } from '../test/push';
import { disablePush, enablePush, refreshPush } from './pushService';

describe('enablePush', () => {
  it('asks permission first, then subscribes and saves the device', async () => {
    const device = fakePushDevice();
    const remote = fakePushRemote();
    await expect(enablePush(device, remote)).resolves.toEqual({ status: 'enabled' });

    const asked = device.requestPermission.mock.invocationCallOrder[0]!;
    expect(asked).toBeLessThan(remote.publicKey.mock.invocationCallOrder[0]!);
    expect(device.subscribe).toHaveBeenCalledWith(PUBLIC_KEY);
    expect(remote.save).toHaveBeenCalledWith(
      expect.objectContaining({ endpoint: 'https://web.push.apple.com/device' }),
    );
  });

  it('does not ask again when permission was already given', async () => {
    const device = fakePushDevice({ permission: 'granted' });
    await expect(enablePush(device, fakePushRemote())).resolves.toEqual({ status: 'enabled' });
    expect(device.requestPermission).not.toHaveBeenCalled();
  });

  it('stops when the user says no', async () => {
    const device = fakePushDevice({ answer: 'denied' });
    const remote = fakePushRemote();
    await expect(enablePush(device, remote)).resolves.toEqual({ status: 'denied' });
    expect(device.subscribe).not.toHaveBeenCalled();
    expect(remote.save).not.toHaveBeenCalled();
  });

  it('reports when push needs the Home Screen app or is unsupported', async () => {
    for (const availability of ['needs_install', 'unsupported'] as const) {
      const device = fakePushDevice({ availability });
      await expect(enablePush(device, fakePushRemote())).resolves.toEqual({
        status: availability,
      });
      expect(device.requestPermission).not.toHaveBeenCalled();
    }
  });

  it('turns failures into a message', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const remote = fakePushRemote();
    remote.publicKey.mockRejectedValueOnce(new Error('Notifications are not set up'));
    await expect(enablePush(fakePushDevice(), remote)).resolves.toEqual({
      status: 'error',
      message: 'Notifications are not set up',
    });
  });
});

describe('disablePush', () => {
  it('unsubscribes and removes the device from the server', async () => {
    const device = fakePushDevice({ permission: 'granted', subscribed: true });
    const remote = fakePushRemote();
    await disablePush(device, remote);
    expect(device.unsubscribe).toHaveBeenCalled();
    expect(remote.remove).toHaveBeenCalledWith('https://web.push.apple.com/device');
  });

  it('does nothing on the server when the device was not subscribed', async () => {
    const remote = fakePushRemote();
    await disablePush(fakePushDevice(), remote);
    expect(remote.remove).not.toHaveBeenCalled();
  });
});

describe('refreshPush', () => {
  it('re-saves an existing subscription', async () => {
    const remote = fakePushRemote();
    await refreshPush(fakePushDevice({ permission: 'granted', subscribed: true }), remote);
    expect(remote.save).toHaveBeenCalledTimes(1);
  });

  it('never prompts and skips devices without permission or a subscription', async () => {
    const remote = fakePushRemote();
    const asking = fakePushDevice();
    await refreshPush(asking, remote);
    await refreshPush(fakePushDevice({ permission: 'granted' }), remote);
    expect(asking.requestPermission).not.toHaveBeenCalled();
    expect(remote.save).not.toHaveBeenCalled();
  });
});
