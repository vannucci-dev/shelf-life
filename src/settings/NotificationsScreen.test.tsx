import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { App } from '../App.tsx';
import type { AuthUser } from '../auth/authService.ts';
import type { Repository } from '../db';
import { fakeAuth } from '../test/auth.ts';
import { fakePushDevice, fakePushRemote } from '../test/push.ts';
import { testRepository } from '../test/repository.ts';

const USER = { id: 'user-1', email: 'me@example.com' };
let repo: Repository;

beforeEach(() => {
  repo = testRepository();
});

function openSettings({
  device = fakePushDevice(),
  remote = fakePushRemote() as ReturnType<typeof fakePushRemote> | null,
  user = USER as AuthUser | null,
} = {}) {
  window.history.replaceState(null, '', '/settings/notifications');
  render(<App repository={repo} auth={fakeAuth(user)} sync={null} push={{ device, remote }} />);
  return { device, remote };
}

const reminderSwitch = () => screen.findByRole('switch', { name: 'Daily reminder' });

describe('Notification settings', () => {
  it('turns reminders on for this device and saves the setting (Req 5.2)', async () => {
    const { device, remote } = openSettings();
    const toggle = await reminderSwitch();
    await waitFor(() => expect(toggle).toBeEnabled());
    expect(toggle).not.toBeChecked();

    fireEvent.click(toggle);

    expect(await screen.findByText('Reminders are on for this phone.')).toBeInTheDocument();
    expect(toggle).toBeChecked();
    expect(device.requestPermission).toHaveBeenCalled();
    expect(remote!.save).toHaveBeenCalled();
    expect((await repo.settings.get()).notifications_enabled).toBe(true);
  });

  it('turns reminders off and forgets this device', async () => {
    await repo.settings.update({ notifications_enabled: true });
    const { remote } = openSettings({
      device: fakePushDevice({ permission: 'granted', subscribed: true }),
    });
    const toggle = await reminderSwitch();
    await waitFor(() => expect(toggle).toBeChecked());

    fireEvent.click(toggle);

    await waitFor(() => expect(toggle).not.toBeChecked());
    expect(remote!.remove).toHaveBeenCalledWith('https://web.push.apple.com/device');
    await waitFor(async () =>
      expect((await repo.settings.get()).notifications_enabled).toBe(false),
    );
  });

  it('saves the reminder time', async () => {
    openSettings();
    fireEvent.change(await screen.findByLabelText('Time'), {
      target: { value: '07:30' },
    });
    await waitFor(async () => expect((await repo.settings.get()).digest_time).toBe('07:30'));
  });

  it('sends a test notification once reminders are on', async () => {
    await repo.settings.update({ notifications_enabled: true });
    const { remote } = openSettings({
      device: fakePushDevice({ permission: 'granted', subscribed: true }),
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Send a test notification' }));
    expect(await screen.findByText(/Test sent/)).toBeInTheDocument();
    expect(remote!.sendTest).toHaveBeenCalled();
  });

  it('notices when reminders are on for the account but not on this device', async () => {
    await repo.settings.update({ notifications_enabled: true });
    openSettings();
    expect(await screen.findByText(/not on this phone yet/)).toBeInTheDocument();
    expect(await reminderSwitch()).not.toBeChecked();
  });

  it('explains blocked notifications', async () => {
    openSettings({ device: fakePushDevice({ permission: 'denied' }) });
    expect(await screen.findByText(/Notifications are blocked/)).toBeInTheDocument();
    expect(await reminderSwitch()).toBeDisabled();
  });

  it('tries again after "I’ve turned them on"', async () => {
    const device = fakePushDevice({ permission: 'denied' });
    openSettings({ device });
    fireEvent.click(await screen.findByRole('button', { name: 'I’ve turned them on' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('still blocked');

    device.permission.mockReturnValue('granted');
    fireEvent.click(screen.getByRole('button', { name: 'I’ve turned them on' }));
    expect(await screen.findByText('Reminders are on for this phone.')).toBeInTheDocument();
    expect(await reminderSwitch()).toBeChecked();
  });

  it('closes back to Settings', async () => {
    openSettings();
    fireEvent.click(await screen.findByRole('button', { name: 'Close' }));
    expect(window.location.pathname).toBe('/settings');
  });

  it('shows Add to Home Screen guidance in iPhone Safari', async () => {
    openSettings({ device: fakePushDevice({ availability: 'needs_install' }) });
    expect(await screen.findByText('Add Shelf Life to your Home Screen')).toBeInTheDocument();
    expect(await reminderSwitch()).toBeDisabled();
  });

  it('asks to sign in first', async () => {
    openSettings({ user: null });
    expect(await screen.findByText('Sign in for reminders')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(window.location.pathname + window.location.search).toBe(
      '/sign-in?next=%2Fsettings%2Fnotifications',
    );
  });

  it('explains when the build has no backend', async () => {
    openSettings({ remote: null });
    expect(await screen.findByText('Reminders need the online app')).toBeInTheDocument();
  });
});
