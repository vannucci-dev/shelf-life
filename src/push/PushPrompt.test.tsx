import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App } from '../App.tsx';
import type { Repository } from '../db';
import { fakeAuth } from '../test/auth.ts';
import { fakePushDevice, fakePushRemote } from '../test/push.ts';
import { testRepository } from '../test/repository.ts';
import { PROMPT_DISMISSED_KEY } from './PushPrompt.tsx';

const USER = { id: 'user-1', email: 'me@example.com' };
let repo: Repository;

beforeEach(() => {
  repo = testRepository();
});

afterEach(() => localStorage.clear());

function renderApp(device = fakePushDevice(), remote = fakePushRemote()) {
  render(<App repository={repo} auth={fakeAuth(USER)} sync={null} push={{ device, remote }} />);
  return { device, remote };
}

describe('reminder prompt', () => {
  it('is not shown on first launch, before any item is added', async () => {
    renderApp();
    expect(await screen.findByRole('region', { name: 'Nothing here yet' })).toBeInTheDocument();
    expect(screen.queryByRole('complementary', { name: 'Reminders' })).not.toBeInTheDocument();
  });

  it('appears after the first item and turns reminders on from the tap', async () => {
    const { device, remote } = renderApp();
    await repo.items.create({ name: 'Milk', location: 'fridge' });

    const prompt = await screen.findByRole('complementary', { name: 'Reminders' });
    expect(device.requestPermission).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Turn on' }));

    expect(await screen.findByText(/Reminders are on/)).toBeInTheDocument();
    expect(prompt).not.toBeInTheDocument();
    expect(device.requestPermission).toHaveBeenCalledTimes(1);
    expect(remote.save).toHaveBeenCalled();
    expect((await repo.settings.get()).notifications_enabled).toBe(true);
  });

  it('stays away after "Not now"', async () => {
    await repo.items.create({ name: 'Milk', location: 'fridge' });
    renderApp();
    fireEvent.click(await screen.findByRole('button', { name: 'Not now' }));
    await waitFor(() =>
      expect(screen.queryByRole('complementary', { name: 'Reminders' })).not.toBeInTheDocument(),
    );
    expect(localStorage.getItem(PROMPT_DISMISSED_KEY)).not.toBeNull();
  });

  it('explains Add to Home Screen in iPhone Safari', async () => {
    await repo.items.create({ name: 'Milk', location: 'fridge' });
    const { device } = renderApp(fakePushDevice({ availability: 'needs_install' }));
    const prompt = await screen.findByRole('complementary', { name: 'Reminders' });
    expect(prompt).toHaveTextContent('Add to Home Screen');
    expect(screen.queryByRole('button', { name: 'Turn on' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Got it' }));
    await waitFor(() => expect(prompt).not.toBeInTheDocument());
    expect(device.requestPermission).not.toHaveBeenCalled();
  });

  it('is not shown once reminders are on, or when permission was refused', async () => {
    await repo.items.create({ name: 'Milk', location: 'fridge' });
    await repo.settings.update({ notifications_enabled: true });
    renderApp();
    expect(await screen.findByText('Milk')).toBeInTheDocument();
    expect(screen.queryByRole('complementary', { name: 'Reminders' })).not.toBeInTheDocument();
  });

  it('is not shown when the browser already blocks notifications', async () => {
    await repo.items.create({ name: 'Milk', location: 'fridge' });
    renderApp(fakePushDevice({ permission: 'denied' }));
    expect(await screen.findByText('Milk')).toBeInTheDocument();
    expect(screen.queryByRole('complementary', { name: 'Reminders' })).not.toBeInTheDocument();
  });
});
