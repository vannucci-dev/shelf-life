import { describe, expect, it, vi } from 'vitest';
import { createLocalRepository, type Repository } from '../db';
import { FakeSyncServer } from '../test/syncServer';
import { createSyncEngine } from './engine';

const USER = '11111111-1111-4111-8111-111111111111';

/** A controllable device clock, so tests can say which write happened last. */
function clock(start: string) {
  let t = Date.parse(start);
  return {
    now: () => new Date(t).toISOString(),
    advance(ms: number) {
      t += ms;
    },
  };
}

/** One simulated device: its own IndexedDB database and clock, signed in as `userId`. */
function device(server: FakeSyncServer, userId = USER, start = '2026-12-01T09:00:00Z') {
  const time = clock(start);
  const repo = createLocalRepository(`device-${crypto.randomUUID()}`, { now: time.now });
  let engine = createSyncEngine({ repo, remote: server.remoteFor(userId), userId });
  return {
    repo,
    time,
    sync: () => engine.sync(),
    signInAs(otherUser: string) {
      engine = createSyncEngine({ repo, remote: server.remoteFor(otherUser), userId: otherUser });
    },
  };
}

async function names(repo: Repository) {
  return (await repo.items.listActive()).map((i) => i.name).sort();
}

describe('sync engine', () => {
  it('pushes local changes and pulls them onto a second device', async () => {
    const server = new FakeSyncServer();
    const phone = device(server);
    const laptop = device(server);

    const milk = await phone.repo.items.create({ name: 'Milk', location: 'fridge' });
    await phone.repo.items.create({
      name: 'Cumin',
      location: 'spice_rack',
      expiry_date: '2027-06-01',
    });
    await phone.repo.settings.update({ expiring_soon_days: 5 });

    // The items come back once with who added them (Req 11.13); nothing else changes.
    expect(await phone.sync()).toEqual({ pushed: 3, pulled: 2, rejected: 0 });
    expect(await phone.repo.outbox.pending()).toEqual([]);
    expect((await phone.repo.items.get(milk.id))?.created_by).toBe(USER);
    expect(await phone.sync()).toEqual({ pushed: 0, pulled: 0, rejected: 0 });

    // On the server the rows belong to the user, not to the device's local owner.
    expect(server.row('items', milk.id)).toMatchObject({ owner_id: USER, name: 'Milk' });
    expect(server.row('items', milk.id)?.quantity).toBeNull();
    expect(server.row('settings', USER)).toMatchObject({ id: USER, expiring_soon_days: 5 });

    expect(await laptop.sync()).toEqual({ pushed: 0, pulled: 3, rejected: 0 });
    expect(await names(laptop.repo)).toEqual(['Cumin', 'Milk']);
    const pulled = await laptop.repo.items.get(milk.id);
    expect(pulled).toEqual({ ...milk, created_by: USER });
    expect(pulled?.updated_at).toMatch(/Z$/);
    expect((await laptop.repo.settings.get()).expiring_soon_days).toBe(5);
    // Pulled rows are not queued to be pushed back.
    expect(await laptop.repo.outbox.pending()).toEqual([]);
  });

  it('syncs an edit made offline once the connection comes back', async () => {
    const server = new FakeSyncServer();
    const phone = device(server);
    const laptop = device(server);
    const milk = await phone.repo.items.create({ name: 'Milk', location: 'fridge', quantity: 2 });
    await phone.sync();
    await laptop.sync();

    server.offline = true;
    phone.time.advance(60_000);
    await phone.repo.items.update(milk.id, { quantity: 1 });
    await expect(phone.sync()).rejects.toThrow('Failed to fetch');
    expect(await phone.repo.outbox.pending()).toHaveLength(1);

    // Meanwhile the laptop keeps syncing (and moving its cursor) once the server is back.
    server.offline = false;
    laptop.time.advance(120_000);
    await laptop.repo.items.create({ name: 'Eggs', location: 'fridge' });
    await laptop.sync();

    // The phone's edit carries an older updated_at than the laptop's latest
    // write, but the server stamps synced_at on arrival, so the laptop still sees it.
    expect(await phone.sync()).toMatchObject({ pushed: 1, pulled: 1 });
    expect(await phone.repo.outbox.pending()).toEqual([]);
    await laptop.sync();
    expect((await laptop.repo.items.get(milk.id))?.quantity).toBe(1);
    expect(await names(phone.repo)).toEqual(['Eggs', 'Milk']);
  });

  it('resolves a conflict in favour of the newest write, whichever device syncs last', async () => {
    const server = new FakeSyncServer();
    const phone = device(server);
    const laptop = device(server);
    const milk = await phone.repo.items.create({ name: 'Milk', location: 'fridge' });
    await phone.sync();
    await laptop.sync();

    // Both edit the same item offline. The laptop's edit is the newer one…
    phone.time.advance(60_000);
    await phone.repo.items.update(milk.id, { name: 'Oat milk', notes: 'phone' });
    laptop.time.advance(120_000);
    await laptop.repo.items.update(milk.id, { name: 'Whole milk' });

    // …but it reaches the server first, and the phone's older edit arrives after.
    await laptop.sync();
    await phone.sync();
    await laptop.sync();

    // Per field (task 21): the newer name wins, and the phone's note, which
    // only the phone changed, is kept.
    expect(server.row('items', milk.id)).toMatchObject({ name: 'Whole milk', notes: 'phone' });
    for (const d of [phone, laptop]) {
      const item = await d.repo.items.get(milk.id);
      expect(item?.name).toBe('Whole milk');
      expect(item?.notes).toBe('phone');
      expect(await d.repo.outbox.pending()).toEqual([]);
    }
  });

  it('keeps a newer local edit when an older version is pulled', async () => {
    const server = new FakeSyncServer();
    const phone = device(server);
    const milk = await phone.repo.items.create({ name: 'Milk', location: 'fridge' });
    await phone.sync();

    // Another device pushed an older version straight to the server.
    server.seed('items', {
      ...server.row('items', milk.id)!,
      name: 'Old name',
      updated_at: '2026-12-01T08:00:00.000+00:00',
    });
    phone.time.advance(1_000);
    await phone.repo.items.update(milk.id, { name: 'Semi-skimmed milk' });
    // Push fails part-way, so the pull sees the older server row while the edit is still pending.
    const older = { ...milk, name: 'Old name', updated_at: '2026-12-01T08:00:00.000Z' };
    await phone.repo.sync.applyRemote('items', [older]);
    expect((await phone.repo.items.get(milk.id))?.name).toBe('Semi-skimmed milk');
    expect(await phone.repo.outbox.pending()).toHaveLength(1);

    await phone.sync();
    expect(server.row('items', milk.id)?.name).toBe('Semi-skimmed milk');
  });

  it('propagates soft deletes and finished items', async () => {
    const server = new FakeSyncServer();
    const phone = device(server);
    const laptop = device(server);
    const typo = await phone.repo.items.create({ name: 'Mlik', location: 'fridge' });
    const bread = await phone.repo.items.create({ name: 'Bread', location: 'pantry' });
    await phone.sync();
    await laptop.sync();
    expect(await names(laptop.repo)).toEqual(['Bread', 'Mlik']);

    phone.time.advance(1_000);
    await phone.repo.items.remove(typo.id);
    await phone.repo.items.finish(bread.id, 'consumed');
    await phone.sync();
    await laptop.sync();

    expect(server.row('items', typo.id)?.deleted_at).toBeTruthy();
    expect(await laptop.repo.items.get(typo.id)).toBeUndefined();
    expect(await names(laptop.repo)).toEqual([]);
    expect((await laptop.repo.items.listAll()).map((i) => [i.name, i.status])).toEqual([
      ['Bread', 'consumed'],
    ]);
  });

  it('syncs a cleared field', async () => {
    const server = new FakeSyncServer();
    const phone = device(server);
    const laptop = device(server);
    const jam = await phone.repo.items.create({
      name: 'Jam',
      location: 'pantry',
      expiry_date: '2027-01-10',
    });
    await phone.sync();
    await laptop.sync();

    phone.time.advance(1_000);
    await phone.repo.items.update(jam.id, { expiry_date: null, expiry_kind: 'none' });
    await phone.sync();
    await laptop.sync();

    const item = await laptop.repo.items.get(jam.id);
    expect(item?.expiry_date).toBeUndefined();
    expect(item?.effective_expiry).toBeUndefined();
  });

  it('pulls in pages and only fetches new rows next time', async () => {
    const server = new FakeSyncServer();
    const phone = device(server);
    for (const name of ['A', 'B', 'C', 'D', 'E']) {
      await phone.repo.items.create({ name, location: 'pantry' });
    }
    await phone.sync();

    const laptop = device(server);
    const engine = createSyncEngine({
      repo: laptop.repo,
      remote: server.remoteFor(USER),
      userId: USER,
      pageSize: 2,
      overlapMs: 0,
    });
    expect((await engine.sync()).pulled).toBe(5);
    expect(await names(laptop.repo)).toEqual(['A', 'B', 'C', 'D', 'E']);

    server.calls.length = 0;
    expect((await engine.sync()).pulled).toBe(0);
    expect(server.calls.filter((c) => c.op === 'pull' && c.table === 'items')).toEqual([
      { op: 'pull', table: 'items', rows: 0 },
    ]);
  });

  it('drops a row the server refuses so it does not block the rest', async () => {
    const server = new FakeSyncServer();
    server.rejectWhen = (table, row) => table === 'items' && row.name === 'Bad';
    const phone = device(server);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await phone.repo.items.create({ name: 'Bad', location: 'pantry' });
    await phone.repo.items.create({ name: 'Good', location: 'pantry' });

    expect(await phone.sync()).toMatchObject({ pushed: 1, rejected: 1 });
    expect(await phone.repo.outbox.pending()).toEqual([]);
    expect([...server.tables.items.values()].map((r) => r.name)).toEqual(['Good']);
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });

  it('keeps one override per barcode when two devices save the same barcode', async () => {
    const server = new FakeSyncServer();
    const phone = device(server);
    const laptop = device(server);
    await phone.repo.overrides.save({ barcode: '5000112548167', name: 'Milk' });
    laptop.time.advance(1_000);
    await laptop.repo.overrides.save({ barcode: '5000112548167', name: 'Semi-skimmed milk' });

    await phone.sync();
    await laptop.sync();
    await phone.sync();

    expect(server.tables.overrides.size).toBe(1);
    for (const d of [phone, laptop]) {
      expect((await d.repo.overrides.get('5000112548167'))?.name).toBe('Semi-skimmed milk');
    }
  });

  it('clears the device before syncing with a different account', async () => {
    const server = new FakeSyncServer();
    const phone = device(server);
    await phone.repo.items.create({ name: 'Alice’s milk', location: 'fridge' });
    await phone.sync();

    const bob = '22222222-2222-4222-8222-222222222222';
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    phone.signInAs(bob);
    expect(await phone.sync()).toEqual({ pushed: 0, pulled: 0, rejected: 0 });
    expect(await names(phone.repo)).toEqual([]);
    expect([...server.tables.items.values()].map((r) => r.owner_id)).toEqual([USER]);
    info.mockRestore();
  });

  it('pushes items added before signing in on the first sync', async () => {
    const server = new FakeSyncServer();
    const phone = device(server);
    await phone.repo.items.create({ name: 'Rice', location: 'pantry' });
    await phone.repo.items.create({ name: 'Oregano', location: 'spice_rack' });

    expect((await phone.sync()).pushed).toBe(2);
    expect(server.tables.items.size).toBe(2);
  });

  it('syncs saved recipes, including removing one (Req 10.7)', async () => {
    const server = new FakeSyncServer();
    const phone = device(server);
    const laptop = device(server);

    const pie = await phone.repo.recipes.save({
      title: 'Spinach and feta pie',
      ingredients: [{ name: 'spinach', quantity: '200 g' }, { name: 'feta' }],
      steps: [],
      minutes: 60,
      tags: ['vegetarian'],
      source: 'url',
      source_url: 'https://www.bbcgoodfood.com/recipes/spinach-feta-pie',
    });
    expect(await phone.sync()).toMatchObject({ pushed: 1, rejected: 0 });
    expect(server.row('recipes', pie.id)).toMatchObject({
      owner_id: USER,
      title: 'Spinach and feta pie',
      source: 'url',
    });

    await laptop.sync();
    expect(await laptop.repo.recipes.list()).toEqual([{ ...pie, created_by: USER }]);

    laptop.time.advance(1000);
    await laptop.repo.recipes.remove(pie.id);
    await laptop.sync();
    await phone.sync();
    expect(await phone.repo.recipes.list()).toEqual([]);
  });
});
