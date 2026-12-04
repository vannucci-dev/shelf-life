import { describe, expect, it, vi } from 'vitest';
import {
  lookupBarcode,
  mapCategory,
  openFoodFactsUrl,
  toProductRow,
  type BarcodeLookupDeps,
  type ProductRow,
} from './lookup';

const NOW = '2026-12-01T12:00:00.000Z';
const CODE = '5000157024671';

const BEANS = {
  product_name: 'Baked Beanz',
  product_name_en: 'Baked Beans in Tomato Sauce',
  brands: 'Heinz, Kraft Heinz',
  quantity: '415 g',
  categories_tags: ['en:plant-based-foods', 'en:canned-foods', 'en:canned-legumes'],
};

function fakeDeps(options: { cached?: ProductRow | null; response?: () => Promise<Response> }) {
  const store = new Map<string, ProductRow>();
  if (options.cached) store.set(options.cached.barcode, options.cached);
  const deps: BarcodeLookupDeps = {
    getCached: vi.fn(async (code: string) => store.get(code) ?? null),
    putCached: vi.fn(async (row: ProductRow) => {
      store.set(row.barcode, row);
    }),
    fetchOpenFoodFacts: vi.fn(
      options.response ??
        (async () => Response.json({ status: 1, product: BEANS }, { status: 200 })),
    ),
    now: () => NOW,
  };
  return { deps, store };
}

const cachedRow = (fetchedAt: string, name = 'Cached beans'): ProductRow => ({
  barcode: CODE,
  name,
  brand: 'Heinz',
  quantity_text: '415 g',
  category: 'tinned_food',
  source: 'open_food_facts',
  fetched_at: fetchedAt,
});

describe('lookupBarcode', () => {
  it('answers from the cache without calling Open Food Facts', async () => {
    const { deps } = fakeDeps({ cached: cachedRow('2026-11-30T00:00:00.000Z') });
    const result = await lookupBarcode(deps, CODE);
    expect(result).toMatchObject({
      status: 'found',
      cached: true,
      product: { name: 'Cached beans' },
    });
    expect(deps.fetchOpenFoodFacts).not.toHaveBeenCalled();
  });

  it('fetches from Open Food Facts on a miss and caches the result', async () => {
    const { deps, store } = fakeDeps({});
    const result = await lookupBarcode(deps, CODE);
    expect(deps.fetchOpenFoodFacts).toHaveBeenCalledWith(openFoodFactsUrl(CODE));
    expect(result).toEqual({
      status: 'found',
      cached: false,
      product: {
        barcode: CODE,
        name: 'Baked Beans in Tomato Sauce',
        brand: 'Heinz',
        quantity_text: '415 g',
        category: 'tinned_food',
        source: 'open_food_facts',
        fetched_at: NOW,
      },
    });
    expect(store.get(CODE)?.name).toBe('Baked Beans in Tomato Sauce');
  });

  it('refreshes a stale cache entry', async () => {
    const { deps } = fakeDeps({ cached: cachedRow('2026-01-01T00:00:00.000Z') });
    const result = await lookupBarcode(deps, CODE);
    expect(result).toMatchObject({ status: 'found', cached: false });
  });

  it('falls back to a stale entry when Open Food Facts is down', async () => {
    const { deps } = fakeDeps({
      cached: cachedRow('2026-01-01T00:00:00.000Z'),
      response: async () => {
        throw new Error('timeout');
      },
    });
    expect(await lookupBarcode(deps, CODE)).toMatchObject({ status: 'found', cached: true });
  });

  it('reports not found for a 404 and does not cache it', async () => {
    const { deps } = fakeDeps({
      response: async () =>
        Response.json({ status: 0, status_verbose: 'product not found' }, { status: 404 }),
    });
    expect(await lookupBarcode(deps, CODE)).toEqual({ status: 'not_found' });
    expect(deps.putCached).not.toHaveBeenCalled();
  });

  it('treats a product with no name as not found', async () => {
    const { deps } = fakeDeps({
      response: async () => Response.json({ status: 1, product: { brands: 'Tesco' } }),
    });
    expect(await lookupBarcode(deps, CODE)).toEqual({ status: 'not_found' });
  });

  it('reports unavailable when Open Food Facts fails and nothing is cached', async () => {
    const { deps } = fakeDeps({ response: async () => new Response('busy', { status: 503 }) });
    expect(await lookupBarcode(deps, CODE)).toEqual({ status: 'unavailable' });
  });

  it('still answers when the cache write fails', async () => {
    const { deps } = fakeDeps({});
    vi.mocked(deps.putCached).mockRejectedValueOnce(new Error('db down'));
    vi.spyOn(console, 'error').mockImplementationOnce(() => {});
    expect(await lookupBarcode(deps, CODE)).toMatchObject({ status: 'found' });
  });

  it('rejects anything that is not a barcode without calling out', async () => {
    const { deps } = fakeDeps({});
    for (const code of ['', '12345', 'abc123456', '123456789012345', '../../etc']) {
      expect(await lookupBarcode(deps, code)).toEqual({ status: 'invalid' });
    }
    expect(deps.getCached).not.toHaveBeenCalled();
    expect(deps.fetchOpenFoodFacts).not.toHaveBeenCalled();
  });
});

describe('toProductRow', () => {
  it('falls back through the name fields and tidies whitespace', () => {
    expect(toProductRow(CODE, { product_name: '  Oat  milk ' }, NOW)?.name).toBe('Oat milk');
    expect(toProductRow(CODE, { generic_name: 'Milk' }, NOW)?.name).toBe('Milk');
    expect(toProductRow(CODE, { product_name: '', brands: 'X' }, NOW)).toBeNull();
  });
});

describe('mapCategory', () => {
  it.each([
    [['en:dairies', 'en:milks', 'en:semi-skimmed-milks'], 'milk'],
    [['en:dairies', 'en:fermented-milk-products', 'en:yogurts', 'en:greek-yogurts'], 'yoghurt'],
    [['en:dairies', 'en:cheeses', 'en:cheddar-cheese', 'en:hard-cheeses'], 'hard_cheese'],
    [['en:plant-based-foods', 'en:cereals-and-potatoes', 'en:pastas', 'en:spaghetti'], 'pasta'],
    [['en:condiments', 'en:spices', 'en:ground-spices', 'en:paprika'], 'ground_spices'],
    [['en:frozen-foods', 'en:ice-creams'], 'ice_cream'],
    [['en:snacks', 'en:biscuits'], null],
  ])('%j → %s', (tags, expected) => {
    expect(mapCategory(tags)).toBe(expected);
  });

  it('handles missing tags', () => {
    expect(mapCategory(undefined)).toBeNull();
    expect(mapCategory([])).toBeNull();
  });
});
