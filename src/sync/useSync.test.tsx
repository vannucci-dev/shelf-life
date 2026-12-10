import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { App } from '../App.tsx';
import { fakeAuth } from '../test/auth.ts';
import { testRepository } from '../test/repository.ts';
import { FakeSyncServer } from '../test/syncServer.ts';

const user = { id: 'user-1', email: 'lorenzo@example.test' };

function seedMilk(server: FakeSyncServer) {
  server.seed('items', {
    id: '0b6a3f2e-6a58-4a0e-9d3c-5f0e2a1b7c11',
    owner_id: user.id,
    name: 'Milk from the other phone',
    location: 'fridge',
    expiry_kind: 'none',
    source: 'manual',
    status: 'active',
    created_at: '2026-12-01T09:00:00.000+00:00',
    updated_at: '2026-12-01T09:00:00.000+00:00',
    deleted_at: null,
  });
}

describe('sync in the app', () => {
  it('pulls items from another device when the app starts signed in', async () => {
    const server = new FakeSyncServer();
    seedMilk(server);
    render(
      <App repository={testRepository()} auth={fakeAuth(user)} sync={server.remoteFor(user.id)} />,
    );
    expect(await screen.findByText('Milk from the other phone')).toBeInTheDocument();
  });

  it('does not sync while signed out', async () => {
    const server = new FakeSyncServer();
    seedMilk(server);
    render(
      <App repository={testRepository()} auth={fakeAuth()} sync={server.remoteFor(user.id)} />,
    );
    expect(await screen.findByRole('region', { name: 'Nothing here yet' })).toBeInTheDocument();
    expect(server.calls).toEqual([]);
  });

  it('starts syncing after sign-in and shows the status in Settings → Account', async () => {
    const server = new FakeSyncServer();
    const auth = fakeAuth();
    const repo = testRepository();
    await repo.items.create({ name: 'Rice', location: 'pantry' });
    window.history.replaceState(null, '', '/sign-in?next=%2Fsettings%2Faccount');
    render(<App repository={repo} auth={auth} sync={server.remoteFor(user.id)} household={null} />);

    fireEvent.change(await screen.findByLabelText('Email'), { target: { value: user.email } });
    fireEvent.click(screen.getByRole('button', { name: 'Email me a code' }));
    fireEvent.change(await screen.findByLabelText('Code'), {
      target: { value: '123456' },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    });

    expect(await screen.findByRole('heading', { name: 'Account' })).toBeInTheDocument();
    expect(await screen.findByText(/^Today at \d\d:\d\d$/)).toBeInTheDocument();
    expect([...server.tables.items.values()].map((r) => [r.name, r.owner_id])).toEqual([
      ['Rice', 'user-1'],
    ]);
  });

  it('shows when a sync fails', async () => {
    const server = new FakeSyncServer();
    server.offline = true;
    window.history.replaceState(null, '', '/settings/account');
    render(
      <App repository={testRepository()} auth={fakeAuth(user)} sync={server.remoteFor(user.id)} />,
    );
    expect(
      await screen.findByText(/Couldn’t sync just now \(Failed to fetch\)/),
    ).toBeInTheDocument();
  });
});
