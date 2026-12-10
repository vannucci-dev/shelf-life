import { describe, expect, it } from 'vitest';
import type { CompactItem } from './compactInventory';
import { daysText, matchPill, orderForSearch, searchingFor, stepFor } from './recipeText';
import type { SuggestedRecipe } from './remote';

function item(name: string, over: Partial<CompactItem> = {}): CompactItem {
  return {
    id: name.toLowerCase(),
    name,
    category: null,
    location: 'fridge',
    quantity: null,
    unit: null,
    days_left: null,
    expiring: false,
    opened: false,
    ...over,
  };
}

describe('orderForSearch', () => {
  it('puts Home’s items first, then expiring soonest first, then the rest by date', () => {
    const items = [
      item('Rice'),
      item('Yoghurt', { days_left: 9 }),
      item('Curry', { days_left: 2, expiring: true }),
      item('Milk', { days_left: 1, expiring: true }),
      item('Peas', { days_left: 3, expiring: true }),
    ];
    expect(orderForSearch(items, []).map((i) => i.name)).toEqual([
      'Milk',
      'Curry',
      'Peas',
      'Yoghurt',
      'Rice',
    ]);
    expect(orderForSearch(items, ['peas']).map((i) => i.name)[0]).toBe('Peas');
  });
});

describe('words', () => {
  it('says how long an expiring item has', () => {
    expect(daysText(item('Milk', { days_left: 0, expiring: true }))).toBe('Today');
    expect(daysText(item('Milk', { days_left: 1, expiring: true }))).toBe('1 day');
    expect(daysText(item('Milk', { days_left: -2, expiring: true }))).toBe('Past best before');
    expect(daysText(item('Rice', { days_left: 40 }))).toBeNull();
  });

  it('names what the loader is finding recipes for', () => {
    const milk = item('Milk', { expiring: true });
    const curry = item('Leftover curry', { expiring: true });
    const peas = item('Peas', { expiring: true });
    expect(searchingFor([milk, curry, item('Rice')])).toBe('Milk and Leftover curry');
    expect(searchingFor([milk, curry, peas])).toBe('Milk, Leftover curry and 1 more');
    expect(searchingFor([item('Rice')])).toBe('what you have');
  });

  it('shows the expiring food a recipe uses, or how many ingredients you have', () => {
    const base = { ingredients: [] } as unknown as SuggestedRecipe;
    const have = (name: string, expiring = false) => ({
      name,
      quantity: null,
      item_id: name,
      status: 'have' as const,
      expiring,
    });
    const missing = (name: string) => ({
      ...have(name),
      item_id: null,
      status: 'missing' as const,
    });
    expect(
      matchPill({ ...base, ingredients: [have('milk', true), have('curry', true), have('rice')] }),
    ).toEqual({ text: 'Uses Milk, Curry', good: true });
    expect(
      matchPill({ ...base, ingredients: [have('rice'), missing('a'), missing('b'), missing('c')] }),
    ).toEqual({ text: 'You have 1 of 4', good: false });
  });
});

describe('stepFor', () => {
  it('steps by one for things you count and a round tenth for weights and volumes', () => {
    expect(stepFor({ quantity: 2, unit: 'portions' })).toBe(1);
    expect(stepFor({ quantity: 6, unit: undefined })).toBe(1);
    expect(stepFor({ quantity: 1, unit: 'L' })).toBe(0.1);
    expect(stepFor({ quantity: 500, unit: 'g' })).toBe(50);
    expect(stepFor({ quantity: 300, unit: 'g' })).toBe(50);
    expect(stepFor({ quantity: 2, unit: 'kg' })).toBe(0.2);
  });
});

describe('matchPill with not enough of an item', () => {
  it('does not count an ingredient the user has too little of', () => {
    const base = {
      id: 'r',
      title: 'Stuffed peppers',
      source_url: 'https://www.jamieoliver.com/x',
      source_name: 'Jamie Oliver',
      summary: '',
      minutes: null,
      servings: null,
      tags: [],
      uses_items: ['p'],
      missing: ['red peppers'],
      expiring_items: ['p'],
      uses_expiring_count: 1,
      source: 'url' as const,
    };
    const pill = matchPill({
      ...base,
      ingredients: [
        {
          name: 'red peppers',
          quantity: '6',
          item_id: 'p',
          status: 'have',
          expiring: true,
          short: true,
          have_text: '1',
        },
        { name: 'rice', quantity: '200 g', item_id: null, status: 'missing', expiring: false },
      ],
    });
    expect(pill).toEqual({ text: 'You have 0 of 2', good: true });
  });
});
