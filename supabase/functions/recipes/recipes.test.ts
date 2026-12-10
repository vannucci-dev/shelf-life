import { describe, expect, it, vi } from 'vitest';
import {
  buildUserText,
  cacheKey,
  isStaple,
  needsMoreThanHave,
  normaliseRecipes,
  normaliseUrl,
  parseRequest,
  RecipesTimeoutError,
  siteFor,
  suggestRecipes,
  type Filters,
  type InventoryItem,
  type ModelReply,
  type RecipesInput,
} from './recipes';

function item(
  overrides: Partial<InventoryItem> & Pick<InventoryItem, 'id' | 'name'>,
): InventoryItem {
  return {
    category: null,
    location: 'fridge',
    quantity: null,
    unit: null,
    days_left: null,
    expiring: false,
    opened: false,
    ...overrides,
  };
}

const spinach = item({ id: 'a-spinach', name: 'Spinach', days_left: 1, expiring: true });
const feta = item({ id: 'b-feta', name: 'Feta', opened: true, days_left: 4 });
const eggs = item({ id: 'c-eggs', name: 'Eggs', quantity: 6, days_left: 10 });
const cumin = item({ id: 'd-cumin', name: 'Ground cumin', location: 'spice_rack' });
const items = [spinach, feta, eggs, cumin];

const noFilters: Filters = { max_minutes: null, diet: [], only_have: false };

const SPANAKOPITA = 'https://www.jamieoliver.com/recipes/spinach-feta-pie';
const FRITTATA = 'https://www.jamieoliver.com/recipes/spinach-frittata/';
const SHAKSHUKA = 'https://www.olivemagazine.com/recipes/shakshuka?utm=1';

const seen = new Set([SPANAKOPITA, FRITTATA, SHAKSHUKA].map((u) => normaliseUrl(u)!));

const answer = {
  recipes: [
    {
      title: 'Shakshuka',
      url: SHAKSHUKA,
      minutes: 30,
      servings: 2,
      summary: 'Uses your eggs.',
      tags: ['Eggs'],
      ingredients: [
        { name: 'eggs', quantity: '4', item: 'i3' },
        { name: 'chopped tomatoes', quantity: '400 g can', item: null },
        { name: 'ground cumin', quantity: '1 tsp', item: 'i4' },
        { name: 'olive oil', quantity: '1 tbsp', item: null },
      ],
    },
    {
      title: 'Spinach and feta pie',
      url: SPANAKOPITA,
      minutes: 60,
      servings: 4,
      summary: 'Uses the spinach before it wilts.',
      tags: ['vegetarian', 'pie'],
      ingredients: [
        { name: 'spinach', quantity: '200 g', item: 'i1' },
        { name: 'feta', quantity: '100 g', item: 'i2' },
        { name: 'filo pastry', quantity: '6 sheets', item: null },
        { name: 'salt', quantity: null, item: null },
      ],
    },
    {
      title: 'Spinach frittata',
      url: FRITTATA,
      minutes: 20,
      servings: 2,
      summary: 'Quick and uses the spinach.',
      tags: [],
      ingredients: [
        { name: 'spinach', quantity: '100 g', item: 'i1' },
        { name: 'eggs', quantity: '4', item: 'i3' },
        { name: 'parmesan', quantity: '20 g', item: 'i99' },
      ],
    },
  ],
};

describe('parseRequest', () => {
  it('accepts a compact inventory and filters, and drops unknown diets', () => {
    const parsed = parseRequest({
      items: [{ id: 'x', name: '  Milk ', location: 'fridge', days_left: 2, expiring: true }],
      filters: { max_minutes: 30, diet: ['vegan', 'paleo'], only_have: true },
    });
    expect(parsed).toEqual({
      ok: true,
      input: {
        items: [
          {
            id: 'x',
            name: 'Milk',
            category: null,
            location: 'fridge',
            quantity: null,
            unit: null,
            days_left: 2,
            expiring: true,
            opened: false,
          },
        ],
        filters: { max_minutes: 30, diet: ['vegan'], only_have: true },
        refresh: false,
      },
      cacheOnly: false,
    });
  });

  it('reads cache_only, which a refresh overrides', () => {
    const items = [{ id: 'x', name: 'Milk', location: 'fridge' }];
    expect(parseRequest({ items, cache_only: true })).toMatchObject({ ok: true, cacheOnly: true });
    expect(parseRequest({ items, cache_only: true, refresh: true })).toMatchObject({
      ok: true,
      cacheOnly: false,
    });
  });

  it('refuses an empty inventory and malformed bodies', () => {
    expect(parseRequest({ items: [] })).toMatchObject({ ok: false });
    expect(parseRequest({ items: [{ id: 'x', name: 'Milk', location: 'shed' }] })).toMatchObject({
      ok: false,
    });
    expect(parseRequest(null)).toMatchObject({ ok: false });
  });
});

describe('sites and URLs', () => {
  it('only accepts the allowed recipe sites, including their subdomains', () => {
    expect(siteFor('https://www.jamieoliver.com/recipes/x')).toBe('jamieoliver.com');
    expect(siteFor('https://realfood.tesco.com/recipes/x')).toBe('realfood.tesco.com');
    expect(siteFor('https://jamieoliver.com.evil.example/recipes/x')).toBeNull();
    // Blocks Anthropic's crawler, so the API refuses requests that list it.
    expect(siteFor('https://www.bbcgoodfood.com/recipes/x')).toBeNull();
    expect(siteFor('https://example.com/recipes/x')).toBeNull();
    expect(siteFor('javascript:alert(1)')).toBeNull();
  });

  it('compares URLs without www, query, fragment or trailing slash', () => {
    expect(normaliseUrl('https://www.Example.com/a/b/?x=1#y')).toBe('example.com/a/b');
    expect(normaliseUrl('not a url')).toBeNull();
  });
});

describe('isStaple', () => {
  it('treats salt, pepper, oil and water as always available (Req 10.5)', () => {
    for (const name of ['Salt', 'black pepper', 'Olive oil', 'extra virgin olive oil', 'water']) {
      expect(isStaple(name)).toBe(true);
    }
    expect(isStaple('chilli oil')).toBe(false);
    expect(isStaple('butter')).toBe(false);
  });
});

describe('cacheKey', () => {
  const input: RecipesInput = { items, filters: noFilters, refresh: false };

  it('ignores item order and the exact days left', async () => {
    const reordered = { ...input, items: [...items].reverse() };
    const nextDay = {
      ...input,
      items: items.map((i) => ({ ...i, days_left: (i.days_left ?? 0) - 1 })),
    };
    const key = await cacheKey(input);
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    expect(await cacheKey(reordered)).toBe(key);
    expect(await cacheKey(nextDay)).toBe(key);
  });

  it('changes with the inventory, what is expiring and the filters', async () => {
    const key = await cacheKey(input);
    expect(await cacheKey({ ...input, items: items.slice(1) })).not.toBe(key);
    expect(
      await cacheKey({ ...input, items: items.map((i) => ({ ...i, expiring: true })) }),
    ).not.toBe(key);
    expect(await cacheKey({ ...input, filters: { ...noFilters, diet: ['vegan'] } })).not.toBe(key);
  });
});

describe('buildUserText', () => {
  it('lists items by location with short references and expiry notes', () => {
    const text = buildUserText(items, { max_minutes: 30, diet: ['vegetarian'], only_have: true });
    expect(text).toContain(
      'Fridge:\n- i1: Spinach (expiring in 1 day)\n- i2: Feta (opened)\n- i3: Eggs, 6',
    );
    expect(text).toContain('Spice rack:\n- i4: Ground cumin');
    expect(text).toContain('- Diet: vegetarian.');
    expect(text).toContain('- At most 30 minutes in total.');
    expect(text).toContain('- Only what I have: on.');
    expect(text).not.toContain('different ideas');
    expect(buildUserText(items, noFilters, true)).toContain('different ideas');
  });
});

describe('normaliseRecipes', () => {
  it('maps references to items, labels ingredients and ranks expiring use first', () => {
    const recipes = normaliseRecipes(answer, items, noFilters, seen)!;
    expect(recipes.map((r) => r.title)).toEqual([
      // Two expiring/opened items, one missing.
      'Spinach and feta pie',
      // One expiring item, one missing (the made-up reference i99 counts as missing).
      'Spinach frittata',
      // No expiring items.
      'Shakshuka',
    ]);
    const pie = recipes[0]!;
    expect(pie).toMatchObject({
      id: 'jamieoliver.com/recipes/spinach-feta-pie',
      source_url: SPANAKOPITA,
      source_name: 'Jamie Oliver',
      minutes: 60,
      servings: 4,
      uses_items: ['a-spinach', 'b-feta'],
      expiring_items: ['a-spinach', 'b-feta'],
      uses_expiring_count: 2,
      missing: ['filo pastry'],
      source: 'url',
    });
    expect(pie.ingredients.map((i) => i.status)).toEqual(['have', 'have', 'missing', 'staple']);
    expect(recipes[1]!.ingredients[2]).toMatchObject({
      name: 'parmesan',
      item_id: null,
      status: 'missing',
    });
    expect(recipes[2]!.tags).toEqual(['eggs']);
  });

  it('drops recipes whose page was not found in this call, or is not on an allowed site', () => {
    const onlyPie = new Set([normaliseUrl(SPANAKOPITA)!]);
    expect(normaliseRecipes(answer, items, noFilters, onlyPie)!.map((r) => r.title)).toEqual([
      'Spinach and feta pie',
    ]);
    const offSite = {
      recipes: [{ ...answer.recipes[1], url: 'https://example.com/recipes/spinach-feta-pie' }],
    };
    const everything = new Set([normaliseUrl('https://example.com/recipes/spinach-feta-pie')!]);
    expect(normaliseRecipes(offSite, items, noFilters, everything)).toEqual([]);
  });

  it('applies the time and "only what I have" filters again', () => {
    expect(
      normaliseRecipes(answer, items, { ...noFilters, max_minutes: 30 }, seen)!.map((r) => r.title),
    ).toEqual(['Spinach frittata', 'Shakshuka']);
    expect(normaliseRecipes(answer, items, { ...noFilters, only_have: true }, seen)).toEqual([]);
  });

  it('drops recipes that use nothing from the inventory, and duplicates', () => {
    const noItems = {
      recipes: [
        { ...answer.recipes[0], ingredients: [{ name: 'bread', quantity: null, item: null }] },
        answer.recipes[1],
        { ...answer.recipes[1], url: `${SPANAKOPITA}/` },
      ],
    };
    expect(normaliseRecipes(noItems, items, noFilters, seen)!.map((r) => r.title)).toEqual([
      'Spinach and feta pie',
    ]);
  });

  it('returns null for an answer of the wrong shape', () => {
    expect(normaliseRecipes({ nope: [] }, items, noFilters, seen)).toBeNull();
  });
});

describe('suggestRecipes', () => {
  const input: RecipesInput = { items, filters: noFilters, refresh: false };
  const reply = (overrides: Partial<ModelReply> = {}): ModelReply => ({
    answer,
    seenUrls: seen,
    stopReason: 'tool_use',
    model: 'claude-opus-5-5',
    ...overrides,
  });

  it('returns ranked, verified recipes', async () => {
    const callModel = vi.fn(async () => reply());
    const result = await suggestRecipes(callModel, input);
    expect(result).toMatchObject({ status: 'ok', model: 'claude-opus-5-5' });
    expect(result.status === 'ok' && result.recipes).toHaveLength(3);
    expect(callModel.mock.calls[0]![0].text).toContain('i1: Spinach');
  });

  it('is unusable when no answer comes back or no page can be verified', async () => {
    expect(await suggestRecipes(async () => reply({ answer: null }), input)).toEqual({
      status: 'unusable',
    });
    expect(await suggestRecipes(async () => reply({ seenUrls: new Set() }), input)).toEqual({
      status: 'unusable',
    });
  });

  it('is ok with no recipes when real pages just miss the filters', async () => {
    const result = await suggestRecipes(async () => reply(), {
      ...input,
      filters: { ...noFilters, only_have: true },
    });
    expect(result).toEqual({ status: 'ok', recipes: [], model: 'claude-opus-5-5' });
  });

  it('reports timeouts and failures', async () => {
    expect(
      await suggestRecipes(async () => {
        throw new RecipesTimeoutError();
      }, input),
    ).toEqual({ status: 'timeout' });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(
      await suggestRecipes(async () => {
        throw new Error('boom');
      }, input),
    ).toEqual({ status: 'unavailable' });
  });
});

describe('needsMoreThanHave', () => {
  const peppers = item({ id: 'p', name: 'Red peppers', quantity: 1 });
  const chillies = item({ id: 'c', name: 'Red Chillies', quantity: 75, unit: 'g' });
  const milk = item({ id: 'm', name: 'Milk', quantity: 1, unit: 'L' });
  const passata = item({ id: 't', name: 'Passata', quantity: 1, unit: 'jar' });

  it.each([
    ['6', peppers, true],
    ['6 red peppers', peppers, true],
    ['1', peppers, false],
    ['1-2', peppers, false],
    ['200 g', chillies, true],
    ['50g', chillies, false],
    ['0.2 kg', chillies, true],
    ['500 ml', milk, false],
    ['1½ litres', milk, true],
    ['2 x 400 ml', milk, false],
  ])('%s of %o', (quantity, which, short) => {
    expect(needsMoreThanHave(quantity, which)).toBe(short);
  });

  it('never guesses when the amounts can’t be compared', () => {
    expect(needsMoreThanHave('3 cloves', peppers)).toBe(false);
    expect(needsMoreThanHave('2 tbsp', chillies)).toBe(false);
    expect(needsMoreThanHave('200 g', peppers)).toBe(false);
    expect(needsMoreThanHave('500 g', passata)).toBe(false);
    expect(needsMoreThanHave('a handful', peppers)).toBe(false);
    expect(needsMoreThanHave(null, peppers)).toBe(false);
    expect(needsMoreThanHave('6', item({ id: 'x', name: 'Peppers' }))).toBe(false);
  });

  it('marks a recipe that needs 6 peppers when there is 1, and counts it as missing', () => {
    const one = item({ id: 'p', name: 'Red peppers', quantity: 1 });
    const recipes = normaliseRecipes(
      {
        recipes: [
          {
            title: 'Stuffed peppers',
            url: FRITTATA,
            minutes: 40,
            servings: 4,
            summary: 'Peppers',
            tags: [],
            ingredients: [{ name: 'red peppers', quantity: '6', item: 'i1' }],
          },
        ],
      },
      [one],
      noFilters,
      seen,
    )!;
    expect(recipes[0]!.ingredients[0]).toMatchObject({
      status: 'have',
      short: true,
      have_text: '1',
    });
    expect(recipes[0]!.missing).toEqual(['red peppers']);
  });
});

describe('the prompt', () => {
  it('tells Claude quantities are real and varieties don’t match', async () => {
    const { SYSTEM_PROMPT } = await import('./recipes');
    expect(SYSTEM_PROMPT).toContain('coconut yoghurt is not Greek yoghurt');
    expect(SYSTEM_PROMPT).toContain('with 1 pepper, don');
  });
});
