import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ShelfLifeRule } from '../domain';
import { ShelfLifeDB } from './schema';
import { createRepository, RepositoryError, type Repository } from './repository';

const RULES: ShelfLifeRule[] = [
  { category: 'dairy_milk', location: 'fridge', days_unopened: 7, days_after_opening: 3 },
  { category: 'dairy_milk', location: 'freezer', days_unopened: 90, days_after_opening: 30 },
];

let db: ShelfLifeDB;
let repo: Repository;
let clock: string;
let ids: number;

function makeRepo(ownerId = 'user-1') {
  return createRepository(db, {
    ownerId,
    rules: RULES,
    now: () => clock,
    newId: () => `id-${++ids}`,
  });
}

beforeEach(async () => {
  db = new ShelfLifeDB(`test-${crypto.randomUUID()}`);
  clock = '2026-12-01T10:00:00.000Z';
  ids = 0;
  repo = makeRepo();
});

afterEach(async () => {
  await db.delete();
});

async function outboxKeys() {
  return (await repo.outbox.pending()).map((e) => e.key);
}

describe('items.create', () => {
  it('stores an active item with timestamps and queues it (Req 1.1, 1.2, 7.1)', async () => {
    const item = await repo.items.create({ name: '  Milk ', location: 'fridge' });

    expect(item).toMatchObject({
      id: 'id-1',
      owner_id: 'user-1',
      name: 'Milk',
      location: 'fridge',
      status: 'active',
      source: 'manual',
      expiry_kind: 'none',
      created_at: clock,
      updated_at: clock,
    });
    expect(item.deleted_at).toBeUndefined();
    expect(await db.items.get('id-1')).toEqual(item);
    expect(await outboxKeys()).toEqual(['items:id-1']);
  });

  it('accepts the optional fields and derives the effective expiry', async () => {
    const item = await repo.items.create({
      name: 'Milk',
      location: 'fridge',
      category: 'dairy_milk',
      quantity: 2,
      unit: 'L',
      expiry_date: '2026-12-10',
      opened_at: '2026-12-01',
      notes: 'semi-skimmed',
    });

    expect(item.expiry_kind).toBe('best_before');
    // Opened on 1 Dec with a 3-day rule beats the printed 10 Dec.
    expect(item.effective_expiry).toBe('2026-12-04');
  });

  it.each([
    [{ name: '', location: 'fridge' }, /Name/],
    [{ name: '   ', location: 'fridge' }, /Name/],
    [{ name: 'Milk', location: 'garage' }, /location/],
    [{ name: 'Milk', location: 'fridge', quantity: -1 }, /Quantity/],
    [{ name: 'Milk', location: 'fridge', expiry_date: '10/12/2026' }, /expiry_date/],
    [{ name: 'Milk', location: 'fridge', opened_at: '2026-02-30' }, /opened_at/],
  ])('rejects invalid input %j', async (input, message) => {
    // @ts-expect-error deliberately invalid input
    await expect(repo.items.create(input)).rejects.toThrow(message);
    expect(await db.items.count()).toBe(0);
    expect(await db.outbox.count()).toBe(0);
  });
});

describe('items.update', () => {
  it('persists the change, bumps updated_at and re-derives expiry (Req 1.3)', async () => {
    const created = await repo.items.create({
      name: 'Milk',
      location: 'fridge',
      category: 'dairy_milk',
      expiry_date: '2026-12-10',
    });
    clock = '2026-12-02T09:00:00.000Z';

    const updated = await repo.items.update(created.id, { opened_at: '2026-12-02', quantity: 1 });

    expect(updated).toMatchObject({ quantity: 1, effective_expiry: '2026-12-05' });
    expect(updated.created_at).toBe(created.created_at);
    expect(updated.updated_at).toBe(clock);
    expect(await db.items.get(created.id)).toEqual(updated);
  });

  it('clears optional fields with null and leaves undefined ones alone', async () => {
    const created = await repo.items.create({
      name: 'Milk',
      location: 'fridge',
      expiry_date: '2026-12-10',
      notes: 'note',
    });

    const updated = await repo.items.update(created.id, {
      expiry_date: null,
      expiry_kind: 'none',
      notes: undefined,
    });

    expect(updated.expiry_date).toBeUndefined();
    expect(updated.effective_expiry).toBeUndefined();
    expect(updated.notes).toBe('note');
  });

  it('keeps a quantity of zero so the UI can ask about finishing (Req 1.5)', async () => {
    const created = await repo.items.create({ name: 'Eggs', location: 'fridge', quantity: 1 });
    const updated = await repo.items.update(created.id, { quantity: 0 });
    expect(updated).toMatchObject({ quantity: 0, status: 'active' });
  });

  it('rejects an invalid edit without writing', async () => {
    const created = await repo.items.create({ name: 'Milk', location: 'fridge' });
    await expect(repo.items.update(created.id, { name: ' ' })).rejects.toThrow(RepositoryError);
    expect(await db.items.get(created.id)).toEqual(created);
  });

  it('makes updated_at strictly increase even when the clock does not move', async () => {
    const created = await repo.items.create({ name: 'Milk', location: 'fridge' });
    const a = await repo.items.update(created.id, { quantity: 1 });
    clock = '2026-11-30T00:00:00.000Z'; // clock stepped back
    const b = await repo.items.update(created.id, { quantity: 2 });

    expect(a.updated_at > created.updated_at).toBe(true);
    expect(b.updated_at > a.updated_at).toBe(true);
  });

  it('throws not_found for a missing item', async () => {
    await expect(repo.items.update('nope', { quantity: 1 })).rejects.toMatchObject({
      code: 'not_found',
    });
  });
});

describe('items.move', () => {
  it('changes location and applies that location’s rules (Req 1.6)', async () => {
    const created = await repo.items.create({
      name: 'Milk',
      location: 'fridge',
      category: 'dairy_milk',
      opened_at: '2026-12-01',
      expiry_kind: 'best_before',
    });
    expect(created.effective_expiry).toBe('2026-12-04');

    const moved = await repo.items.move(created.id, 'freezer');

    expect(moved).toMatchObject({ id: created.id, location: 'freezer', name: 'Milk' });
    expect(moved.effective_expiry).toBe('2026-12-31');
    expect(await repo.items.listActive('fridge')).toEqual([]);
    expect(await repo.items.listActive('freezer')).toEqual([moved]);
  });

  it('rejects an unknown location', async () => {
    const created = await repo.items.create({ name: 'Milk', location: 'fridge' });
    // @ts-expect-error deliberately invalid
    await expect(repo.items.move(created.id, 'garage')).rejects.toThrow(/location/);
  });
});

describe('items.finish', () => {
  it.each(['consumed', 'discarded'] as const)(
    'records %s and drops the item from active inventory (Req 1.4)',
    async (reason) => {
      const created = await repo.items.create({ name: 'Milk', location: 'fridge' });
      clock = '2026-12-03T18:00:00.000Z';

      const finished = await repo.items.finish(created.id, reason);

      expect(finished).toMatchObject({ status: reason, finished_at: clock, updated_at: clock });
      expect(finished.deleted_at).toBeUndefined();
      expect(await repo.items.listActive()).toEqual([]);
      expect(await repo.items.get(created.id)).toEqual(finished);
    },
  );

  it('rejects an unknown reason', async () => {
    const created = await repo.items.create({ name: 'Milk', location: 'fridge' });
    // @ts-expect-error deliberately invalid
    await expect(repo.items.finish(created.id, 'lost')).rejects.toThrow(RepositoryError);
  });
});

describe('items.restore', () => {
  it('puts a thrown-away item back, for Undo', async () => {
    const created = await repo.items.create({ name: 'Hummus', location: 'fridge' });
    await repo.items.finish(created.id, 'discarded');
    clock = '2026-12-03T18:05:00.000Z';

    const restored = await repo.items.restore(created.id);

    expect(restored).toMatchObject({ status: 'active', updated_at: clock });
    expect(restored.finished_at).toBeUndefined();
    expect(restored.field_updated_at).toMatchObject({ status: clock, finished_at: clock });
    expect((await repo.items.listActive()).map((i) => i.id)).toEqual([created.id]);
  });
});

describe('items.remove', () => {
  it('soft-deletes so the deletion can sync', async () => {
    const created = await repo.items.create({ name: 'Typo', location: 'pantry' });
    clock = '2026-12-01T10:05:00.000Z';

    await repo.items.remove(created.id);

    expect(await repo.items.get(created.id)).toBeUndefined();
    expect(await repo.items.listActive()).toEqual([]);
    expect(await db.items.get(created.id)).toMatchObject({ deleted_at: clock, updated_at: clock });
    expect(await outboxKeys()).toEqual([`items:${created.id}`]);
  });
});

describe('items.listActive', () => {
  it('lists only the owner’s active items, by location, oldest first', async () => {
    const a = await repo.items.create({ name: 'A', location: 'pantry' });
    clock = '2026-12-01T11:00:00.000Z';
    const b = await repo.items.create({ name: 'B', location: 'fridge' });
    clock = '2026-12-01T12:00:00.000Z';
    const c = await repo.items.create({ name: 'C', location: 'pantry' });
    await repo.items.finish(b.id, 'consumed');
    await makeRepo('someone-else').items.create({ name: 'X', location: 'pantry' });

    expect((await repo.items.listActive()).map((i) => i.name)).toEqual(['A', 'C']);
    expect((await repo.items.listActive('pantry')).map((i) => i.id)).toEqual([a.id, c.id]);
    expect(await repo.items.listActive('fridge')).toEqual([]);
  });

  it('cannot read or change another owner’s items', async () => {
    const mine = await repo.items.create({ name: 'Mine', location: 'fridge' });
    const other = makeRepo('someone-else');
    expect(await other.items.get(mine.id)).toBeUndefined();
    await expect(other.items.update(mine.id, { name: 'Theirs' })).rejects.toMatchObject({
      code: 'not_found',
    });
  });
});

describe('items.listByProduct', () => {
  it('lists the owner’s items for a barcode, finished ones too, newest first', async () => {
    const old = await repo.items.create({
      name: 'Beans',
      location: 'pantry',
      product_id: '123456',
    });
    await repo.items.finish(old.id, 'consumed');
    clock = '2026-12-01T11:00:00.000Z';
    const fresh = await repo.items.create({
      name: 'Beans',
      location: 'pantry',
      product_id: '123456',
    });
    const gone = await repo.items.create({
      name: 'Beans',
      location: 'pantry',
      product_id: '123456',
    });
    await repo.items.remove(gone.id);
    await repo.items.create({ name: 'Soup', location: 'pantry', product_id: '654321' });
    await makeRepo('someone-else').items.create({
      name: 'X',
      location: 'pantry',
      product_id: '123456',
    });

    expect((await repo.items.listByProduct('123456')).map((i) => i.id)).toEqual([fresh.id, old.id]);
  });
});

describe('settings', () => {
  it('returns defaults before anything is saved, without writing', async () => {
    expect(await repo.settings.get()).toEqual({
      expiring_soon_days: 3,
      digest_time: '18:00',
      notifications_enabled: false,
      dietary: [],
      keep_photos: false,
    });
    expect(await db.settings.count()).toBe(0);
  });

  it('saves a patch as one synced row per owner', async () => {
    await repo.settings.update({ expiring_soon_days: 5 });
    clock = '2026-12-02T10:00:00.000Z';
    const saved = await repo.settings.update({ dietary: ['vegetarian'] });

    expect(saved).toMatchObject({ expiring_soon_days: 5, dietary: ['vegetarian'] });
    expect(await db.settings.get('user-1')).toMatchObject({
      owner_id: 'user-1',
      created_at: '2026-12-01T10:00:00.000Z',
      updated_at: clock,
    });
    expect(await outboxKeys()).toEqual(['settings:user-1']);
  });

  it('rejects invalid values', async () => {
    await expect(repo.settings.update({ expiring_soon_days: -1 })).rejects.toThrow(RepositoryError);
    await expect(repo.settings.update({ digest_time: '25:00' })).rejects.toThrow(RepositoryError);
    expect(await db.settings.count()).toBe(0);
  });
});

describe('overrides and products', () => {
  it('upserts one override per owner and barcode (Req 9.3)', async () => {
    const first = await repo.overrides.save({ barcode: '5000112637922', name: 'Cola' });
    clock = '2026-12-02T10:00:00.000Z';
    const second = await repo.overrides.save({
      barcode: '5000112637922',
      name: 'Diet cola',
      default_location: 'pantry',
    });

    expect(second).toMatchObject({ id: first.id, created_at: first.created_at, updated_at: clock });
    expect(await repo.overrides.get('5000112637922')).toEqual(second);
    expect(await db.overrides.count()).toBe(1);
    expect(await outboxKeys()).toEqual([`overrides:${first.id}`]);
  });

  it('caches products locally without queueing them for sync', async () => {
    const product = {
      barcode: '123',
      name: 'Beans',
      source: 'open_food_facts' as const,
      fetched_at: clock,
    };
    await repo.products.cache(product);
    expect(await repo.products.get('123')).toEqual(product);
    expect(await db.outbox.count()).toBe(0);
  });
});

describe('outbox', () => {
  it('collapses repeated writes to one entry per record, in queue order', async () => {
    const a = await repo.items.create({ name: 'A', location: 'fridge' });
    clock = '2026-12-01T10:01:00.000Z';
    const b = await repo.items.create({ name: 'B', location: 'fridge' });
    clock = '2026-12-01T10:02:00.000Z';
    await repo.items.update(a.id, { quantity: 3 });

    expect(await outboxKeys()).toEqual([`items:${b.id}`, `items:${a.id}`]);
  });

  it('ack keeps an entry that was re-queued after it was read', async () => {
    const a = await repo.items.create({ name: 'A', location: 'fridge' });
    const b = await repo.items.create({ name: 'B', location: 'fridge' });
    const pushed = await repo.outbox.pending();
    clock = '2026-12-01T10:03:00.000Z';
    await repo.items.update(a.id, { quantity: 1 }); // written during the push

    await repo.outbox.ack(pushed);

    expect(await outboxKeys()).toEqual([`items:${a.id}`]);
    expect(b.id).toBeDefined();
  });
});

describe('persistence', () => {
  it('survives reopening the database (Req 7.1)', async () => {
    const created = await repo.items.create({ name: 'Rice', location: 'pantry' });
    const name = db.name;
    db.close();

    db = new ShelfLifeDB(name);
    repo = makeRepo();
    expect(await repo.items.get(created.id)).toEqual(created);
  });
});

describe('items.watchActive', () => {
  it('emits the active items now and after every write, until stopped', async () => {
    const seen: string[][] = [];
    const next = () =>
      new Promise<void>((resolve) => {
        const count = seen.length;
        const check = () => (seen.length > count ? resolve() : setTimeout(check, 5));
        check();
      });

    const stop = repo.items.watchActive((items) => seen.push(items.map((i) => i.name)));
    await next();
    expect(seen.at(-1)).toEqual([]);

    const milk = await repo.items.create({ name: 'Milk', location: 'fridge' });
    await next();
    expect(seen.at(-1)).toEqual(['Milk']);

    await repo.items.finish(milk.id, 'consumed');
    await next();
    expect(seen.at(-1)).toEqual([]);

    stop();
    const count = seen.length;
    await repo.items.create({ name: 'Eggs', location: 'fridge' });
    await new Promise((r) => setTimeout(r, 50));
    expect(seen).toHaveLength(count);
  });
});

describe('items.listAll', () => {
  it('returns active and finished items but not deleted ones, oldest first', async () => {
    const milk = await repo.items.create({ name: 'Milk', location: 'fridge' });
    clock = '2026-12-01T10:01:00.000Z';
    const eggs = await repo.items.create({ name: 'Eggs', location: 'fridge' });
    const typo = await repo.items.create({ name: 'Mlik', location: 'fridge' });
    await repo.items.finish(eggs.id, 'consumed');
    await repo.items.remove(typo.id);

    const all = await repo.items.listAll();
    expect(all.map((i) => [i.name, i.status])).toEqual([
      ['Milk', 'active'],
      ['Eggs', 'consumed'],
    ]);
    expect(all[0]!.id).toBe(milk.id);
  });
});

describe('clearAll', () => {
  it('removes every local record and pending sync change (Req 8.3)', async () => {
    await repo.items.create({ name: 'Milk', location: 'fridge' });
    await repo.settings.update({ expiring_soon_days: 5 });
    await repo.overrides.save({ barcode: '5000112637922', name: 'Cola' });
    await repo.products.cache({
      barcode: '5000112637922',
      name: 'Cola',
      source: 'open_food_facts',
      fetched_at: clock,
    });

    await repo.clearAll();

    expect(await repo.items.listAll()).toEqual([]);
    expect((await repo.settings.get()).expiring_soon_days).toBe(3);
    expect(await repo.products.get('5000112637922')).toBeUndefined();
    expect(await repo.outbox.pending()).toEqual([]);
    expect(await db.overrides.count()).toBe(0);
  });
});

describe('recipes', () => {
  const pie = {
    title: '  Spinach and feta pie ',
    ingredients: [{ name: 'spinach', quantity: '200 g' }, { name: 'feta' }],
    steps: [],
    minutes: 60,
    tags: ['vegetarian'],
    source: 'url' as const,
    source_url: 'https://www.bbcgoodfood.com/recipes/spinach-feta-pie',
  };

  it('saves a favourite and queues it for sync (Req 10.7)', async () => {
    const saved = await repo.recipes.save(pie);
    expect(saved).toEqual({
      ...pie,
      title: 'Spinach and feta pie',
      id: 'id-1',
      owner_id: 'user-1',
      created_at: clock,
      updated_at: clock,
      field_updated_at: {
        title: clock,
        ingredients: clock,
        steps: clock,
        minutes: clock,
        tags: clock,
        source: clock,
        source_url: clock,
      },
    });
    expect(await repo.recipes.list()).toEqual([saved]);
    expect(await outboxKeys()).toEqual(['recipes:id-1']);
  });

  it('keeps one copy when the same title is saved twice', async () => {
    const first = await repo.recipes.save(pie);
    const again = await repo.recipes.save({ ...pie, title: 'SPINACH AND FETA PIE' });
    expect(again).toEqual(first);
    expect(await repo.recipes.list()).toHaveLength(1);
    expect(await repo.recipes.findByTitle('spinach and feta pie')).toEqual(first);
  });

  it('removes with a soft delete that syncs', async () => {
    const saved = await repo.recipes.save(pie);
    clock = '2026-12-01T11:00:00.000Z';
    await repo.recipes.remove(saved.id);
    expect(await repo.recipes.list()).toEqual([]);
    expect(await db.recipes.get(saved.id)).toMatchObject({ deleted_at: clock, updated_at: clock });
    await expect(repo.recipes.remove(saved.id)).rejects.toMatchObject({ code: 'not_found' });
  });

  it('refuses a recipe without a title or with a bad time', async () => {
    await expect(repo.recipes.save({ ...pie, title: ' ' })).rejects.toBeInstanceOf(RepositoryError);
    await expect(repo.recipes.save({ ...pie, minutes: 0 })).rejects.toBeInstanceOf(RepositoryError);
  });

  it('lists newest first and is cleared with everything else', async () => {
    await repo.recipes.save(pie);
    clock = '2026-12-02T10:00:00.000Z';
    await repo.recipes.save({ ...pie, title: 'Shakshuka' });
    expect((await repo.recipes.list()).map((r) => r.title)).toEqual([
      'Shakshuka',
      'Spinach and feta pie',
    ]);
    await repo.clearAll();
    expect(await db.recipes.count()).toBe(0);
  });
});

describe('field stamps (task 21, ADR-0007)', () => {
  it('stamps every field of a new item and only the changed fields of an edit', async () => {
    const item = await repo.items.create({ name: 'Milk', location: 'fridge', quantity: 2 });
    expect(item.field_updated_at).toEqual({
      name: clock,
      location: clock,
      quantity: clock,
      expiry_kind: clock,
      source: clock,
      status: clock,
    });

    const created = clock;
    clock = '2026-12-01T11:00:00.000Z';
    const edited = await repo.items.update(item.id, { quantity: null, notes: 'Top shelf' });
    expect(edited.field_updated_at).toEqual({
      ...item.field_updated_at,
      quantity: clock,
      notes: clock,
    });
    expect(edited.field_updated_at?.name).toBe(created);

    clock = '2026-12-01T12:00:00.000Z';
    const removed = await repo.items.remove(item.id).then(() => db.items.get(item.id));
    expect(removed?.field_updated_at?.deleted_at).toBe(clock);
    expect(removed?.field_updated_at?.notes).toBe('2026-12-01T11:00:00.000Z');
  });

  it('stamps a derived expiry when an edit changes it', async () => {
    const item = await repo.items.create({
      name: 'Milk',
      location: 'fridge',
      category: 'dairy_milk',
      expiry_date: '2026-12-20',
    });
    clock = '2026-12-01T11:00:00.000Z';
    const opened = await repo.items.update(item.id, { opened_at: '2026-12-01' });
    expect(opened.field_updated_at).toMatchObject({ opened_at: clock, effective_expiry: clock });
  });

  it('stamps settings and overrides per field', async () => {
    await repo.settings.update({ expiring_soon_days: 5 });
    clock = '2026-12-01T11:00:00.000Z';
    await repo.settings.update({ keep_photos: true });
    const row = await db.settings.get('user-1');
    expect(row?.field_updated_at).toMatchObject({
      expiring_soon_days: '2026-12-01T10:00:00.000Z',
      keep_photos: clock,
    });

    await repo.overrides.save({ barcode: '123', name: 'Oat milk', category: 'milk' });
    clock = '2026-12-01T12:00:00.000Z';
    const saved = await repo.overrides.save({ barcode: '123', name: 'Oat drink' });
    expect(saved.field_updated_at).toMatchObject({
      name: clock,
      category: clock, // cleared
      barcode: '2026-12-01T11:00:00.000Z',
    });
  });

  it('treats a record from before task 21 as changed in every field at its updated_at', async () => {
    const legacy = {
      id: 'old-1',
      owner_id: 'user-1',
      name: 'Rice',
      location: 'pantry' as const,
      expiry_kind: 'none' as const,
      source: 'manual' as const,
      status: 'active' as const,
      created_at: '2026-11-01T10:00:00.000Z',
      updated_at: '2026-11-20T10:00:00.000Z',
    };
    await db.items.put(legacy);
    const edited = await repo.items.update('old-1', { quantity: 1 });
    expect(edited.field_updated_at).toMatchObject({
      name: legacy.updated_at,
      location: legacy.updated_at,
      quantity: clock,
    });
  });
});

describe('sync.applyRemote merges per field (task 21)', () => {
  /** The local item as the server would send it back, with other changes. */
  function serverVersion(
    item: Awaited<ReturnType<Repository['items']['create']>>,
    changes: Record<string, unknown>,
    at: string,
  ) {
    const stamps = Object.fromEntries(Object.keys(changes).map((k) => [k, at]));
    return {
      ...item,
      ...changes,
      updated_at: at,
      field_updated_at: { ...item.field_updated_at, ...stamps },
    };
  }

  it('re-applies local fields still waiting in the outbox on top of a pulled row', async () => {
    const item = await repo.items.create({ name: 'Milk', location: 'fridge', quantity: 2 });
    await repo.outbox.ack(await repo.outbox.pending());

    // Another member renames it at 11:00; this phone lowers the quantity at
    // 11:30 and hasn't pushed yet when the rename is pulled.
    const remote = serverVersion(item, { name: 'Oat milk' }, '2026-12-01T11:00:00.000Z');
    clock = '2026-12-01T11:30:00.000Z';
    await repo.items.update(item.id, { quantity: 1 });

    expect(await repo.sync.applyRemote('items', [remote])).toBe(1);
    const merged = await repo.items.get(item.id);
    expect(merged).toMatchObject({ name: 'Oat milk', quantity: 1, updated_at: clock });
    // The quantity still has to reach the server.
    expect(await outboxKeys()).toEqual([`items:${item.id}`]);
  });

  it('takes a newer remote value over a pending local one and drops the entry', async () => {
    const item = await repo.items.create({ name: 'Milk', location: 'fridge', quantity: 2 });
    clock = '2026-12-01T10:30:00.000Z';
    await repo.items.update(item.id, { quantity: 1 });
    const local = await repo.items.get(item.id);

    const remote = serverVersion(local!, { quantity: 0 }, '2026-12-01T11:00:00.000Z');
    await repo.sync.applyRemote('items', [remote]);
    expect((await repo.items.get(item.id))?.quantity).toBe(0);
    expect(await outboxKeys()).toEqual([]);
  });

  it('does not rewrite a version the device already has', async () => {
    const item = await repo.items.create({ name: 'Milk', location: 'fridge' });
    expect(await repo.sync.applyRemote('items', [{ ...item }])).toBe(0);
    expect(await outboxKeys()).toEqual([]);
  });

  it('merges a twin override saved under another id into the pulled one', async () => {
    await repo.overrides.save({ barcode: '123', name: 'Oat milk' });
    clock = '2026-12-01T11:00:00.000Z';
    await repo.overrides.save({ barcode: '123', name: 'Oat milk', default_location: 'pantry' });

    const remote = {
      id: 'other-device',
      owner_id: 'user-1',
      barcode: '123',
      name: 'Oat drink',
      category: 'milk',
      created_at: '2026-12-01T09:00:00.000Z',
      updated_at: '2026-12-01T10:30:00.000Z',
      field_updated_at: {
        barcode: '2026-12-01T09:00:00.000Z',
        name: '2026-12-01T10:30:00.000Z',
        category: '2026-12-01T10:30:00.000Z',
      },
    };
    await repo.sync.applyRemote('overrides', [remote]);
    const merged = await repo.overrides.get('123');
    expect(merged).toMatchObject({
      id: 'other-device',
      name: 'Oat drink',
      category: 'milk',
      default_location: 'pantry',
    });
    // The local default location is newer, so the merged row goes back up.
    expect(await outboxKeys()).toEqual(['overrides:other-device']);
  });
});
