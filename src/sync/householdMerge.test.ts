import { describe, expect, it } from 'vitest';
import { createLocalRepository } from '../db';
import { effectiveExpiry, FORMER_MEMBER, SHELF_LIFE_RULES, type Item } from '../domain';
import { FakeSyncServer } from '../test/syncServer';
import { createSyncEngine } from './engine';

/**
 * Per-field merge with two members of one household (task 21, Req 11.9,
 * 11.10, 7.3, ADR-0007). Ann and Ben each have their own phone; the fake
 * server merges like the `merge_fields` trigger.
 */

const ANN = '11111111-1111-4111-8111-111111111111';
const BEN = '22222222-2222-4222-8222-222222222222';

function member(server: FakeSyncServer, userId: string) {
  let t = Date.parse('2026-12-01T09:00:00Z');
  const repo = createLocalRepository(`member-${crypto.randomUUID()}`, {
    now: () => new Date(t).toISOString(),
  });
  const engine = createSyncEngine({ repo, remote: server.remoteFor(userId), userId });
  return {
    repo,
    /** Moves this phone's clock to `minutes` past 09:00. */
    at(minutes: number) {
      t = Date.parse('2026-12-01T09:00:00Z') + minutes * 60_000;
    },
    sync: () => engine.sync(),
  };
}

function household() {
  const server = new FakeSyncServer();
  server.joinHousehold(BEN, ANN);
  return { server, ann: member(server, ANN), ben: member(server, BEN) };
}

/** What a member sees of an item, without bookkeeping fields. */
async function view(m: ReturnType<typeof member>, id: string) {
  const item = await m.repo.items.get(id);
  if (!item) return undefined;
  const { name, location, quantity, notes } = item;
  return { name, location, quantity, notes };
}

describe('per-field merge between household members', () => {
  it('keeps both changes when two members change different fields', async () => {
    const { server, ann, ben } = household();
    const eggs = await ann.repo.items.create({ name: 'Eggs', location: 'fridge', quantity: 6 });
    await ann.sync();
    await ben.sync();

    // Both offline: Ben uses three, then Ann moves them to the freezer.
    ben.at(3);
    await ben.repo.items.update(eggs.id, { quantity: 3 });
    ann.at(5);
    await ann.repo.items.move(eggs.id, 'freezer');

    // Ann reconnects first this time; the order must not matter.
    await ann.sync();
    await ben.sync();
    await ann.sync();

    const expected = { name: 'Eggs', location: 'freezer', quantity: 3, notes: undefined };
    expect(await view(ann, eggs.id)).toEqual(expected);
    expect(await view(ben, eggs.id)).toEqual(expected);
    expect(server.row('items', eggs.id)).toMatchObject({
      location: 'freezer',
      quantity: 3,
      owner_id: ANN,
    });
    expect(await ann.repo.outbox.pending()).toEqual([]);
    expect(await ben.repo.outbox.pending()).toEqual([]);
    // Both phones hold the same version, stamps included.
    expect(await ann.repo.items.get(eggs.id)).toEqual(await ben.repo.items.get(eggs.id));
  });

  it('keeps the later edit when both change the same field, even if it arrives first', async () => {
    const { ann, ben } = household();
    const eggs = await ann.repo.items.create({ name: 'Eggs', location: 'fridge', quantity: 6 });
    await ann.sync();
    await ben.sync();

    ann.at(10);
    await ann.repo.items.update(eggs.id, { quantity: 2 });
    ben.at(12);
    await ben.repo.items.update(eggs.id, { quantity: 1 });

    await ben.sync();
    await ann.sync();
    await ben.sync();

    expect((await view(ann, eggs.id))?.quantity).toBe(1);
    expect((await view(ben, eggs.id))?.quantity).toBe(1);
    expect(await ann.repo.outbox.pending()).toEqual([]);
  });

  it('lets a delete win over an older edit', async () => {
    const { server, ann, ben } = household();
    const eggs = await ann.repo.items.create({ name: 'Eggs', location: 'fridge', quantity: 6 });
    await ann.sync();
    await ben.sync();

    // Ann renames them offline; later Ben deletes them and syncs.
    ann.at(15);
    await ann.repo.items.update(eggs.id, { name: 'Free-range eggs' });
    ben.at(20);
    await ben.repo.items.remove(eggs.id);
    await ben.sync();

    await ann.sync();
    await ben.sync();

    expect(await ann.repo.items.listActive()).toEqual([]);
    expect(await ben.repo.items.listActive()).toEqual([]);
    expect(server.row('items', eggs.id)?.deleted_at).toBe('2026-12-01T09:20:00.000Z');
  });

  it('merges an offline member who reconnects with an old copy', async () => {
    const { server, ann, ben } = household();
    const eggs = await ann.repo.items.create({ name: 'Eggs', location: 'fridge', quantity: 6 });
    const milk = await ann.repo.items.create({ name: 'Milk', location: 'fridge' });
    await ann.sync();
    await ben.sync();

    // Ben goes offline. Ann keeps editing and syncing.
    server.offline = true;
    ben.at(30);
    await ben.repo.items.update(eggs.id, { notes: 'Top shelf' });
    await ben.repo.items.update(milk.id, { quantity: 1 });
    await expect(ben.sync()).rejects.toThrow();
    server.offline = false;

    for (const [minute, patch] of [
      [5, { quantity: 4 }],
      [6, { name: 'Free-range eggs' }],
      [7, { location: 'freezer' }],
    ] as const) {
      ann.at(minute);
      await ann.repo.items.update(eggs.id, patch);
      await ann.sync();
    }
    ann.at(8);
    await ann.repo.items.finish(milk.id, 'consumed');
    await ann.sync();

    // Ben comes back.
    await ben.sync();
    await ann.sync();

    const expected = {
      name: 'Free-range eggs',
      location: 'freezer',
      quantity: 4,
      notes: 'Top shelf',
    };
    expect(await view(ann, eggs.id)).toEqual(expected);
    expect(await view(ben, eggs.id)).toEqual(expected);
    // Ben's change to the milk lands, and Ann's "used it" is not undone.
    for (const m of [ann, ben]) {
      const row = await m.repo.items.get(milk.id);
      expect(row).toMatchObject({ status: 'consumed', quantity: 1 });
    }
    expect(await ben.repo.outbox.pending()).toEqual([]);
  });

  it('fixes the use-by date when a merge combines changes it depends on', async () => {
    const { server, ann, ben } = household();
    const milk = await ann.repo.items.create({
      name: 'Milk',
      location: 'fridge',
      category: 'milk',
      expiry_date: '2026-12-20',
    });
    await ann.sync();
    await ben.sync();

    // Ben moves it to the freezer; later Ann (who hasn't seen that) opens it.
    // In the fridge, opened milk lasts 3 days; the freezer has no such rule.
    ben.at(3);
    await ben.repo.items.move(milk.id, 'freezer');
    ann.at(5);
    await ann.repo.items.update(milk.id, { opened_at: '2026-12-02' });
    expect((await ann.repo.items.get(milk.id))?.effective_expiry).toBe('2026-12-05');

    await ben.sync();
    // Ann's pull brings Ben's move: her phone sees the stored date is wrong for
    // the freezer and queues a fix, which her next sync pushes.
    await ann.sync();
    expect((await ann.repo.items.get(milk.id))?.effective_expiry).toBe('2026-12-20');
    expect(await ann.repo.outbox.pending()).toHaveLength(1);
    await ann.sync();
    await ben.sync();

    const merged = server.row('items', milk.id)!;
    expect(merged).toMatchObject({ location: 'freezer', opened_at: '2026-12-02' });
    const right = effectiveExpiry(
      { ...(merged as unknown as Item), category: 'milk', expiry_kind: 'best_before' },
      SHELF_LIFE_RULES,
    );
    expect(right).toBe('2026-12-20');
    expect(merged.effective_expiry).toBe(right);
    for (const m of [ann, ben]) {
      expect((await m.repo.items.get(milk.id))?.effective_expiry).toBe(right);
      expect(await m.repo.outbox.pending()).toEqual([]);
    }
  });

  it('keeps each member to their own settings', async () => {
    const { server, ann, ben } = household();
    await ann.repo.settings.update({ expiring_soon_days: 5 });
    await ben.repo.settings.update({ expiring_soon_days: 1 });
    await ann.sync();
    await ben.sync();
    await ann.sync();

    expect((await ann.repo.settings.get()).expiring_soon_days).toBe(5);
    expect((await ben.repo.settings.get()).expiring_soon_days).toBe(1);
    expect(server.row('settings', ANN)?.expiring_soon_days).toBe(5);
  });

  it('shares barcode corrections with the whole household (task 23, Req 11.8)', async () => {
    const { ann, ben } = household();
    await ben.repo.overrides.save({
      barcode: '5000111122223',
      name: 'Oat milk',
      category: 'Dairy',
    });
    await ben.sync();
    await ann.sync();
    expect((await ann.repo.overrides.get('5000111122223'))?.name).toBe('Oat milk');

    // Ann fixes the category; Ben's phone picks it up and keeps his name.
    ann.at(5);
    await ann.repo.overrides.save({
      barcode: '5000111122223',
      name: 'Oat milk',
      category: 'Drinks',
    });
    await ann.sync();
    await ben.sync();
    const seen = await ben.repo.overrides.get('5000111122223');
    expect({ name: seen?.name, category: seen?.category }).toEqual({
      name: 'Oat milk',
      category: 'Drinks',
    });
  });

  it('keeps who added each item, even after another member edits it (Req 11.13)', async () => {
    const { server, ann, ben } = household();
    const milk = await ann.repo.items.create({ name: 'Milk', location: 'fridge' });
    expect(milk.created_by).toBeUndefined(); // not synced yet: added on this phone
    await ann.sync();
    await ben.sync();
    expect((await ben.repo.items.get(milk.id))?.created_by).toBe(ANN);

    ben.at(5);
    await ben.repo.items.update(milk.id, { quantity: 2 });
    await ben.sync();
    await ann.sync();
    expect((await ann.repo.items.get(milk.id))?.created_by).toBe(ANN);
    expect((await ben.repo.items.get(milk.id))?.created_by).toBe(ANN);
    // created_by is never sent: the server keeps owner_id fixed.
    expect(Object.keys(server.row('items', milk.id)!)).not.toContain('created_by');
  });

  it('keeps who saved each recipe, for "saved by" on the Saved tab', async () => {
    const { ann, ben } = household();
    const pie = await ann.repo.recipes.save({
      title: 'Pie',
      ingredients: [],
      steps: [],
      tags: [],
      source: 'url',
      source_url: 'https://example.com/pie',
    });
    await ann.sync();
    await ben.sync();
    expect((await ben.repo.recipes.list()).find((r) => r.id === pie.id)?.created_by).toBe(ANN);
  });

  it('marks items whose adder deleted their account', async () => {
    const { server, ann } = household();
    server.seed('items', {
      id: 'aaaaaaaa-0000-4000-8000-000000000001',
      owner_id: null,
      household_id: server.householdOf(ANN),
      name: 'Rice',
      location: 'pantry',
      expiry_kind: 'none',
      source: 'manual',
      status: 'active',
      created_at: '2026-12-01T08:00:00.000Z',
      updated_at: '2026-12-01T08:00:00.000Z',
    });
    await ann.sync();
    expect((await ann.repo.items.get('aaaaaaaa-0000-4000-8000-000000000001'))?.created_by).toBe(
      FORMER_MEMBER,
    );
  });

  it('pulls every item once more on a device synced before created_by was kept', async () => {
    const { ann, ben } = household();
    const milk = await ann.repo.items.create({ name: 'Milk', location: 'fridge' });
    await ann.sync();
    await ben.sync();
    // Ben's phone as the old version left it: no created_by, and a pull cursor
    // well past the row, so a normal pull wouldn't fetch it again.
    const old = await ben.repo.items.get(milk.id);
    await ben.repo.clearAll();
    await ben.repo.sync.applyRemote('items', [{ ...old!, created_by: undefined } as never]);
    await ben.repo.sync.setState('cursor:items', '2026-12-31T00:00:00.000000+00:00');
    expect((await ben.repo.items.get(milk.id))?.created_by).toBeUndefined();

    await ben.sync();
    expect((await ben.repo.items.get(milk.id))?.created_by).toBe(ANN);
  });
});
