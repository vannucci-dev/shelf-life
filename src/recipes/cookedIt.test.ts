import { describe, expect, it } from 'vitest';
import type { Item } from '../domain';
import { cookedChanges, cookedPlan, parseAmount, quantityLeft } from './cookedIt';
import type { SuggestedRecipe } from './remote';

function item(id: string, name: string, quantity?: number, unit?: string): Item {
  return {
    id,
    name,
    owner_id: 'local',
    created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-01T00:00:00Z',
    location: 'fridge',
    expiry_kind: 'none',
    source: 'manual',
    status: 'active',
    ...(quantity !== undefined && { quantity }),
    ...(unit !== undefined && { unit }),
  };
}

describe('parseAmount', () => {
  it.each([
    ['200 g', { kind: 'measure', dimension: 'mass', base: 200 }],
    ['1.5kg', { kind: 'measure', dimension: 'mass', base: 1500 }],
    ['1,5 L', { kind: 'measure', dimension: 'volume', base: 1500 }],
    ['2 tbsp', { kind: 'measure', dimension: 'volume', base: 30 }],
    ['½ tsp', { kind: 'measure', dimension: 'volume', base: 2.5 }],
    ['1 1/2 cups', { kind: 'measure', dimension: 'volume', base: 360 }],
    ['2 x 400g tins', { kind: 'measure', dimension: 'mass', base: 800 }],
    ['400g tin', { kind: 'measure', dimension: 'mass', base: 400 }],
    ['2', { kind: 'count', count: 2, word: '' }],
    ['3 cloves', { kind: 'count', count: 3, word: 'clove' }],
    ['2-3 tomatoes', { kind: 'count', count: 3, word: 'tomato' }],
  ])('reads %s', (text, expected) => {
    expect(parseAmount(text)).toEqual(expected);
  });

  it.each(['a handful', 'to taste', '', null])('gives up on %s', (text) => {
    expect(parseAmount(text)).toBeUndefined();
  });
});

describe('quantityLeft', () => {
  it('subtracts in the item unit, converting where needed', () => {
    expect(quantityLeft({ quantity: 500, unit: 'g' }, parseAmount('200 g'))).toBe(300);
    expect(quantityLeft({ quantity: 1, unit: 'kg' }, parseAmount('250 g'))).toBe(0.75);
    expect(quantityLeft({ quantity: 1, unit: 'L' }, parseAmount('300 ml'))).toBe(0.7);
  });

  it('counts things when both sides are counts', () => {
    expect(quantityLeft({ quantity: 6 }, parseAmount('2'))).toBe(4);
    expect(quantityLeft({ quantity: 6, unit: 'pcs' }, parseAmount('2'))).toBe(4);
    expect(quantityLeft({ quantity: 3, unit: 'tins' }, parseAmount('2 tins'))).toBe(1);
  });

  it('never goes below zero', () => {
    expect(quantityLeft({ quantity: 100, unit: 'g' }, parseAmount('200 g'))).toBe(0);
  });

  it('returns null when the units do not compare', () => {
    expect(quantityLeft({ quantity: 1, unit: 'L' }, parseAmount('200 g'))).toBeNull();
    expect(quantityLeft({ quantity: 1, unit: 'bulb' }, parseAmount('3 cloves'))).toBeNull();
    expect(quantityLeft({ quantity: 500, unit: 'g' }, parseAmount('2'))).toBeNull();
    expect(quantityLeft({ quantity: 1, unit: 'L' }, undefined)).toBeNull();
    expect(quantityLeft({}, parseAmount('2'))).toBeNull();
  });
});

const recipe: SuggestedRecipe = {
  id: 'r',
  title: 'Shakshuka',
  source_url: 'https://www.recipetineats.com/shakshuka/',
  source_name: 'RecipeTin Eats',
  summary: '',
  minutes: 30,
  servings: 2,
  tags: [],
  ingredients: [
    { name: 'eggs', quantity: '4', item_id: 'eggs', status: 'have', expiring: true },
    { name: 'butter', quantity: '20 g', item_id: 'butter', status: 'have', expiring: false },
    { name: 'butter', quantity: '10 g', item_id: 'butter', status: 'have', expiring: false },
    { name: 'cumin', quantity: '1 tsp', item_id: 'cumin', status: 'have', expiring: false },
    { name: 'milk', quantity: 'a splash', item_id: 'milk', status: 'have', expiring: false },
    { name: 'feta', quantity: '50 g', item_id: 'feta', status: 'have', expiring: true },
    { name: 'onion', quantity: '1', item_id: null, status: 'missing', expiring: false },
  ],
  uses_items: ['eggs', 'butter', 'cumin', 'milk', 'feta'],
  missing: ['onion'],
  expiring_items: ['eggs', 'feta'],
  uses_expiring_count: 2,
  source: 'url',
};

describe('cookedPlan', () => {
  const stock = [
    item('eggs', 'Eggs', 6),
    item('butter', 'Butter', 250, 'g'),
    item('cumin', 'Cumin'),
    item('milk', 'Milk', 1, 'L'),
  ];

  it('suggests what is left, ticking only the confident rows', () => {
    const plan = cookedPlan(recipe, stock);
    expect(plan.rows.map((r) => [r.item.name, r.uses, r.suggestedLeft, r.include])).toEqual([
      ['Eggs', '4 eggs', 2, true],
      ['Butter', '20 g butter, 10 g butter', 220, true],
      ['Cumin', '1 tsp cumin', null, false],
      ['Milk', 'a splash milk', null, false],
    ]);
    expect(plan.gone).toEqual(['feta']);
  });
});

describe('cookedChanges', () => {
  it('turns choices into used-up and reduced items, skipping no-ops', () => {
    const eggs = item('eggs', 'Eggs', 6);
    const butter = item('butter', 'Butter', 250, 'g');
    const cumin = item('cumin', 'Cumin');
    const milk = item('milk', 'Milk', 1, 'L');
    const feta = item('feta', 'Feta', 200, 'g');
    expect(
      cookedChanges([
        { item: eggs, include: true, left: 0 },
        { item: butter, include: true, left: 220 },
        { item: cumin, include: true, left: null },
        { item: milk, include: true, left: 1 },
        { item: feta, include: false, left: 150 },
        { item: item('x', 'X', 3), include: true, left: null },
      ]),
    ).toEqual([
      { kind: 'finish', itemId: 'eggs' },
      { kind: 'reduce', itemId: 'butter', quantity: 220 },
      { kind: 'finish', itemId: 'cumin' },
    ]);
  });
});
