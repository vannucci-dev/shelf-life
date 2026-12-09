import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { App } from '../App.tsx';
import { createLocalRepository } from '../db';
import { fakeAuth } from '../test/auth.ts';
import { testRepository } from '../test/repository.ts';
import { FakeSyncServer } from '../test/syncServer.ts';
import { createSyncEngine } from './engine';

/**
 * A quantity change on one member's phone shows on the others' within
 * seconds (Req 7.3, 11): the phone pushes right after the change, and the
 * server's change notice makes the other phones pull, without waiting for
 * their 60-second timer or for the app to regain focus.
 */

const ANN = { id: '11111111-1111-4111-8111-111111111111', email: 'ann@example.test' };
const BEN = { id: '22222222-2222-4222-8222-222222222222', email: 'ben@example.test' };

async function annWithEggs(server: FakeSyncServer) {
  const repo = createLocalRepository(`ann-${crypto.randomUUID()}`);
  const engine = createSyncEngine({ repo, remote: server.remoteFor(ANN.id), userId: ANN.id });
  const eggs = await repo.items.create({ name: 'Eggs', location: 'fridge', quantity: 6 });
  await engine.sync();
  return { repo, sync: () => engine.sync(), eggs };
}

function household() {
  const server = new FakeSyncServer();
  server.joinHousehold(BEN.id, ANN.id);
  return server;
}

/** The quantity on the item's row. */
function quantityOf(name: string) {
  return screen
    .getByText(name, { selector: '.row-title' })
    .closest('li')!
    .querySelector('.row-meta')!;
}

describe('live household sync', () => {
  it("shows another member's quantity change without waiting for the timer", async () => {
    window.history.replaceState(null, '', '/inventory');
    const server = household();
    const ann = await annWithEggs(server);
    render(
      <App repository={testRepository()} auth={fakeAuth(BEN)} sync={server.remoteFor(BEN.id)} />,
    );
    expect(await screen.findByText('Eggs')).toBeInTheDocument();
    await waitFor(() => expect(quantityOf('Eggs')).toHaveTextContent('6'));

    await act(async () => {
      await ann.repo.items.update(ann.eggs.id, { quantity: 4 });
      await ann.sync();
    });

    await waitFor(() => expect(quantityOf('Eggs')).toHaveTextContent('4'), { timeout: 3_000 });
  });

  it('sends a quantity change to the household right after the tap', async () => {
    window.history.replaceState(null, '', '/inventory');
    const server = household();
    const ann = await annWithEggs(server);
    render(
      <App repository={testRepository()} auth={fakeAuth(BEN)} sync={server.remoteFor(BEN.id)} />,
    );
    fireEvent.click(await screen.findByRole('button', { name: /^Eggs/ }));
    const sheet = await screen.findByRole('dialog', { name: 'Eggs' });
    fireEvent.click(within(sheet).getByRole('button', { name: 'One less Eggs' }));
    await waitFor(() => expect(quantityOf('Eggs')).toHaveTextContent('5'));

    await waitFor(() => expect(server.row('items', ann.eggs.id)?.quantity).toBe(5), {
      timeout: 3_000,
    });
    await ann.sync();
    expect((await ann.repo.items.get(ann.eggs.id))?.quantity).toBe(5);
  });
});
