import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Repository } from '../db';
import type { Product } from '../domain';
import { testRepository } from '../test/repository';
import { lookupProduct } from './lookup';
import type { BarcodeRemote, RemoteLookup } from './remote';

const CODE = '5000157024671';
const BEANS: Product = {
  barcode: CODE,
  name: 'Baked Beans',
  brand: 'Heinz',
  quantity_text: '415 g',
  category: 'tinned_food',
  source: 'open_food_facts',
  fetched_at: '2026-12-01T10:00:00.000Z',
};

let repo: Repository;

function fakeRemote(answer: RemoteLookup): BarcodeRemote {
  return { lookup: vi.fn(async () => answer) };
}

beforeEach(() => {
  repo = testRepository();
});

describe('lookupProduct', () => {
  it('answers from the local cache without asking the server (Req 9.5)', async () => {
    await repo.products.cache(BEANS);
    const remote = fakeRemote({ status: 'error' });
    const result = await lookupProduct(CODE, { repo, remote, online: false });
    expect(result).toEqual({
      status: 'found',
      source: 'cache',
      details: {
        name: 'Baked Beans',
        brand: 'Heinz',
        quantity_text: '415 g',
        category: 'tinned_food',
      },
    });
    expect(remote.lookup).not.toHaveBeenCalled();
  });

  it('lets the user’s override win over the cached product', async () => {
    await repo.products.cache(BEANS);
    await repo.overrides.save({ barcode: CODE, name: 'Beanz', default_location: 'fridge' });
    const result = await lookupProduct(CODE, { repo, remote: null, online: true });
    expect(result).toMatchObject({
      status: 'found',
      source: 'override',
      details: { name: 'Beanz', brand: 'Heinz', location: 'fridge', category: 'tinned_food' },
    });
  });

  it('answers from an override alone, offline (Req 9.3, 9.5)', async () => {
    await repo.overrides.save({ barcode: CODE, name: 'Own-brand beans' });
    const remote = fakeRemote({ status: 'error' });
    const result = await lookupProduct(CODE, { repo, remote, online: false });
    expect(result).toMatchObject({
      status: 'found',
      source: 'override',
      details: { name: 'Own-brand beans' },
    });
    expect(remote.lookup).not.toHaveBeenCalled();
  });

  it('asks the server on a miss and caches what it finds', async () => {
    const remote = fakeRemote({ status: 'found', product: BEANS });
    const result = await lookupProduct(CODE, { repo, remote, online: true });
    expect(result).toMatchObject({
      status: 'found',
      source: 'server',
      details: { name: 'Baked Beans' },
    });
    expect(await repo.products.get(CODE)).toEqual(BEANS);
  });

  it('applies an override without a name on top of the server answer', async () => {
    await repo.overrides.save({ barcode: CODE, default_location: 'fridge' });
    const remote = fakeRemote({ status: 'found', product: BEANS });
    const result = await lookupProduct(CODE, { repo, remote, online: true });
    expect(result).toMatchObject({
      source: 'server',
      details: { name: 'Baked Beans', location: 'fridge' },
    });
  });

  it.each([
    [{ status: 'not_found' } as RemoteLookup, { status: 'not_found' }],
    [{ status: 'signed_out' } as RemoteLookup, { status: 'unavailable', reason: 'signed_out' }],
    [{ status: 'error' } as RemoteLookup, { status: 'unavailable', reason: 'error' }],
  ])('passes on the server’s %j', async (answer, expected) => {
    expect(await lookupProduct(CODE, { repo, remote: fakeRemote(answer), online: true })).toEqual(
      expected,
    );
  });

  it('does not call the server offline or without a backend', async () => {
    const remote = fakeRemote({ status: 'found', product: BEANS });
    expect(await lookupProduct(CODE, { repo, remote, online: false })).toEqual({
      status: 'unavailable',
      reason: 'offline',
    });
    expect(await lookupProduct(CODE, { repo, remote: null, online: true })).toEqual({
      status: 'unavailable',
      reason: 'no_backend',
    });
    expect(remote.lookup).not.toHaveBeenCalled();
  });

  it('falls back to an earlier item from the same barcode', async () => {
    const item = await repo.items.create({
      name: 'Beans',
      location: 'pantry',
      category: 'tinned_food',
      product_id: CODE,
    });
    await repo.items.finish(item.id, 'consumed');
    expect(await lookupProduct(CODE, { repo, remote: null, online: false })).toEqual({
      status: 'found',
      source: 'inventory',
      details: { name: 'Beans', location: 'pantry', category: 'tinned_food' },
    });
  });
});
