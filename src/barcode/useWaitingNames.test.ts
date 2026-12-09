import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Repository } from '../db';
import { testRepository } from '../test/repository.ts';
import type { BarcodeRemote } from './remote';
import { formatBarcode, waitingName } from './reviewDraft';
import { fillWaitingNames } from './useWaitingNames';

const CODE = '5012345678900';
let repo: Repository;

beforeEach(() => {
  repo = testRepository();
});

describe('naming items scanned offline', () => {
  it('formats barcodes as printed', () => {
    expect(formatBarcode(CODE)).toBe('5 012345 678900');
    expect(formatBarcode('96385074')).toBe('96385074');
  });

  it('replaces the stand-in name once the barcode is found', async () => {
    const item = await repo.items.create({
      name: waitingName(CODE),
      location: 'fridge',
      product_id: CODE,
      source: 'barcode',
    });
    const other = await repo.items.create({ name: 'Barcode 1', location: 'pantry' });
    const remote: BarcodeRemote = {
      lookup: vi.fn(async (code: string) => ({
        status: 'found' as const,
        product: {
          barcode: code,
          name: 'Oat drink',
          category: 'milk',
          source: 'open_food_facts' as const,
          fetched_at: '2026-12-08T10:00:00Z',
        },
      })),
    };
    await fillWaitingNames(repo, remote);
    expect(await repo.items.get(item.id)).toMatchObject({ name: 'Oat drink', category: 'milk' });
    expect((await repo.items.get(other.id))?.name).toBe('Barcode 1');
    expect(remote.lookup).toHaveBeenCalledTimes(1);
  });

  it('keeps the stand-in when the barcode is still unknown', async () => {
    const item = await repo.items.create({
      name: waitingName(CODE),
      location: 'fridge',
      product_id: CODE,
      source: 'barcode',
    });
    await fillWaitingNames(repo, { lookup: async () => ({ status: 'not_found' }) });
    expect((await repo.items.get(item.id))?.name).toBe(waitingName(CODE));
  });
});
