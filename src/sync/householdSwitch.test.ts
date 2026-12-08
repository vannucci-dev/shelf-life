import { describe, expect, it } from 'vitest';
import { createLocalRepository } from '../db';
import { FakeSyncServer } from '../test/syncServer';
import { createSyncEngine } from './engine';

/**
 * A device whose account moves to another household (task 22, Req 11.3–11.5,
 * 11.12): joining, leaving and being removed. The device clears the old
 * household's rows and pulls the new household's.
 */

const ANN = '11111111-1111-4111-8111-111111111111';
const BEN = '22222222-2222-4222-8222-222222222222';

function phone(server: FakeSyncServer, userId: string) {
  const repo = createLocalRepository(`phone-${crypto.randomUUID()}`);
  const engine = createSyncEngine({ repo, remote: server.remoteFor(userId), userId });
  return { repo, sync: () => engine.sync() };
}

async function names(repo: ReturnType<typeof createLocalRepository>) {
  return (await repo.items.listActive()).map((i) => i.name).sort();
}

describe('moving between households', () => {
  it('does not clear anything the first time a device learns its household', async () => {
    const server = new FakeSyncServer();
    const ann = phone(server, ANN);
    await ann.repo.items.create({ name: 'Milk', location: 'fridge' });

    const result = await ann.sync();
    expect(result.householdChanged).toBeUndefined();
    expect(await names(ann.repo)).toEqual(['Milk']);
  });

  it('swaps in the new household after joining without bringing items', async () => {
    const server = new FakeSyncServer();
    const ann = phone(server, ANN);
    const ben = phone(server, BEN);
    await ann.repo.items.create({ name: 'Ann’s milk', location: 'fridge' });
    await ben.repo.items.create({ name: 'Ben’s eggs', location: 'fridge' });
    await ben.repo.settings.update({ expiring_soon_days: 6 });
    await ann.sync();
    await ben.sync();

    server.joinHousehold(BEN, ANN);
    const result = await ben.sync();

    expect(result.householdChanged).toEqual({ removedFrom: null });
    expect(await names(ben.repo)).toEqual(['Ann’s milk']);
    // Settings are per person and stay.
    expect((await ben.repo.settings.get()).expiring_soon_days).toBe(6);
  });

  it('brings the joiner’s items back from the server when they chose to bring them', async () => {
    const server = new FakeSyncServer();
    const ann = phone(server, ANN);
    const ben = phone(server, BEN);
    await ann.repo.items.create({ name: 'Ann’s milk', location: 'fridge' });
    const eggs = await ben.repo.items.create({ name: 'Ben’s eggs', location: 'fridge' });
    await ann.sync();
    await ben.sync();

    server.joinHousehold(BEN, ANN, { bringItems: true });
    await ben.sync();
    await ann.sync();

    expect(await names(ben.repo)).toEqual(['Ann’s milk', 'Ben’s eggs']);
    expect(await names(ann.repo)).toEqual(['Ann’s milk', 'Ben’s eggs']);
    expect(await ben.repo.items.get(eggs.id)).toMatchObject({ name: 'Ben’s eggs' });
  });

  it('drops unsent changes to the old household’s rows instead of pushing them', async () => {
    const server = new FakeSyncServer();
    const ann = phone(server, ANN);
    const ben = phone(server, BEN);
    await ann.repo.items.create({ name: 'Ann’s milk', location: 'fridge' });
    const eggs = await ben.repo.items.create({ name: 'Ben’s eggs', location: 'fridge' });
    await ann.sync();
    await ben.sync();

    // Ben's phone edits offline while his account joins Ann's household elsewhere.
    await ben.repo.items.update(eggs.id, { quantity: 2 });
    await ben.repo.settings.update({ expiring_soon_days: 4 });
    server.joinHousehold(BEN, ANN);
    const result = await ben.sync();

    expect(result.rejected).toBe(0);
    expect(server.row('items', eggs.id)?.quantity).toBeNull();
    expect(server.row('settings', BEN)?.expiring_soon_days).toBe(4);
    expect(await ben.repo.outbox.pending()).toEqual([]);
  });

  it('tells a removed member which household they were removed from and clears its rows', async () => {
    const server = new FakeSyncServer();
    server.joinHousehold(BEN, ANN);
    const ann = phone(server, ANN);
    const ben = phone(server, BEN);
    await ann.repo.items.create({ name: 'Ann’s milk', location: 'fridge' });
    await ann.sync();
    await ben.sync();
    expect(await names(ben.repo)).toEqual(['Ann’s milk']);

    server.leaveHousehold(BEN, { removedFrom: 'Flat 3' });
    const result = await ben.sync();

    expect(result.householdChanged).toEqual({ removedFrom: 'Flat 3' });
    expect(await names(ben.repo)).toEqual([]);
    // Only once: the next sync is an ordinary one.
    expect((await ben.sync()).householdChanged).toBeUndefined();

    // What he adds now goes to his new household, not Ann's.
    await ben.repo.items.create({ name: 'Ben’s bread', location: 'pantry' });
    await ben.sync();
    await ann.sync();
    expect(await names(ann.repo)).toEqual(['Ann’s milk']);
  });

  it('keeps the household’s items on the other members’ phones when someone leaves', async () => {
    const server = new FakeSyncServer();
    server.joinHousehold(BEN, ANN);
    const ann = phone(server, ANN);
    const ben = phone(server, BEN);
    await ben.repo.items.create({ name: 'Ben’s eggs', location: 'fridge' });
    await ben.sync();
    await ann.sync();

    server.leaveHousehold(BEN);
    expect((await ben.sync()).householdChanged).toEqual({ removedFrom: null });
    expect((await ann.sync()).householdChanged).toBeUndefined();
    expect(await names(ann.repo)).toEqual(['Ben’s eggs']);
    expect(await names(ben.repo)).toEqual([]);
  });
});
