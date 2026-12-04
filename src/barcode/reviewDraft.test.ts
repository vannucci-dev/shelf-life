import { describe, expect, it } from 'vitest';
import type { Item, ShelfLifeRule } from '../domain';
import type { LookupResult } from './lookup';
import {
  estimateFor,
  incrementedQuantity,
  initialDraft,
  overrideFor,
  toNewItem,
  validateDraft,
  type Draft,
} from './reviewDraft';

const CODE = '5000157024671';
const RULES: ShelfLifeRule[] = [
  { category: 'tinned_food', location: 'pantry', days_unopened: 365 },
  { category: 'tinned_food', location: 'fridge', days_unopened: 3 },
  { category: 'milk', location: 'fridge', days_unopened: 7 },
];

const FOUND: LookupResult = {
  status: 'found',
  source: 'server',
  details: { name: 'Baked Beans', brand: 'Heinz', quantity_text: '415 g', category: 'tinned_food' },
};

const match = (fields: Partial<Item>) => ({ id: 'item-1', location: 'fridge', ...fields }) as Item;

describe('initialDraft', () => {
  it('pre-fills name, type, pack size and the category’s usual location (Req 9.1)', () => {
    expect(initialDraft(FOUND, 2, [], RULES)).toEqual({
      name: 'Baked Beans',
      category: 'tinned_food',
      location: 'pantry',
      quantity: '830',
      unit: 'g',
      expiry_date: '',
      expiry_kind: 'best_before',
      mode: 'new',
    });
  });

  it('prefers the user’s location, then the matching item’s', () => {
    const withLocation: LookupResult = {
      ...FOUND,
      details: { ...FOUND.details, location: 'freezer' },
    } as LookupResult;
    expect(initialDraft(withLocation, 1, [match({})], RULES).location).toBe('freezer');
    expect(initialDraft(FOUND, 1, [match({ location: 'fridge' })], RULES).location).toBe('fridge');
  });

  it('defaults to “+1 quantity” when the item is already in stock (Req 9.4)', () => {
    expect(initialDraft(FOUND, 1, [match({})], RULES).mode).toBe('increment');
  });

  it('starts empty when nothing was found, counting the scans', () => {
    expect(initialDraft({ status: 'not_found' }, 3, [], RULES)).toMatchObject({
      name: '',
      category: '',
      location: 'pantry',
      quantity: '3',
      unit: '',
    });
  });
});

describe('incrementedQuantity', () => {
  it('adds a pack size per scan when the units agree', () => {
    expect(incrementedQuantity({ quantity: 415, unit: 'g' }, '415 g', 1)).toBe(830);
    expect(incrementedQuantity({ quantity: 200, unit: 'G' }, '415 g', 2)).toBe(1030);
  });

  it('otherwise adds one per scan', () => {
    expect(incrementedQuantity({ quantity: 2, unit: 'tins' }, '415 g', 1)).toBe(3);
    expect(incrementedQuantity({ quantity: 1 }, undefined, 2)).toBe(3);
  });

  it('treats a missing quantity as one pack', () => {
    expect(incrementedQuantity({ unit: 'g' }, '415 g', 1)).toBe(830);
    expect(incrementedQuantity({}, undefined, 1)).toBe(2);
  });
});

describe('estimateFor', () => {
  it('uses the rule for the draft’s type and location (Req 4.1)', () => {
    expect(estimateFor({ category: 'milk', location: 'fridge' }, RULES, '2026-12-01')).toBe(
      '2026-12-08',
    );
    expect(estimateFor({ category: '', location: 'fridge' }, RULES, '2026-12-01')).toBeUndefined();
  });
});

const draft = (fields: Partial<Draft> = {}): Draft => ({
  ...initialDraft(FOUND, 1, [], RULES),
  ...fields,
});

describe('validateDraft', () => {
  it('needs a name and a sensible quantity for a new entry', () => {
    expect(validateDraft(draft())).toBeNull();
    expect(validateDraft(draft({ name: '  ' }))).toBe('name');
    expect(validateDraft(draft({ quantity: '-1' }))).toBe('quantity');
    expect(validateDraft(draft({ name: '', mode: 'increment' }))).toBeNull();
  });
});

describe('toNewItem', () => {
  it('links the item to its barcode', () => {
    expect(toNewItem(CODE, draft({ name: ' Beans ', expiry_date: '2027-03-01' }))).toEqual({
      name: 'Beans',
      location: 'pantry',
      product_id: CODE,
      source: 'barcode',
      category: 'tinned_food',
      quantity: 415,
      unit: 'g',
      expiry_date: '2027-03-01',
      expiry_kind: 'best_before',
    });
  });

  it('marks an item with no date as having none', () => {
    const item = toNewItem(CODE, draft({ quantity: '', unit: '', category: '' }));
    expect(item).toEqual({
      name: 'Baked Beans',
      location: 'pantry',
      product_id: CODE,
      source: 'barcode',
      expiry_kind: 'none',
    });
  });
});

describe('overrideFor', () => {
  it('always remembers the answer for a code that was not found (Req 9.3)', () => {
    const initial = initialDraft({ status: 'not_found' }, 1, [], RULES);
    const typed = { ...initial, name: 'Own-brand beans', location: 'pantry' as const };
    expect(overrideFor(CODE, { status: 'not_found' }, initial, typed)).toEqual({
      barcode: CODE,
      name: 'Own-brand beans',
      default_location: 'pantry',
    });
  });

  it('remembers corrections to a found product, and nothing otherwise', () => {
    const initial = draft();
    expect(overrideFor(CODE, FOUND, initial, initial)).toBeNull();
    expect(overrideFor(CODE, FOUND, initial, { ...initial, expiry_date: '2027-01-01' })).toBeNull();
    expect(overrideFor(CODE, FOUND, initial, { ...initial, location: 'fridge' })).toEqual({
      barcode: CODE,
      name: 'Baked Beans',
      category: 'tinned_food',
      default_location: 'fridge',
    });
  });

  it('saves nothing when adding to an existing item', () => {
    const initial = draft({ mode: 'increment' });
    expect(overrideFor(CODE, { status: 'not_found' }, initial, initial)).toBeNull();
  });
});
