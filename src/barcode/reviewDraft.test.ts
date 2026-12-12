import { describe, expect, it } from 'vitest';
import type { Item, ShelfLifeRule } from '../domain';
import type { LookupResult } from './lookup';
import {
  estimateFor,
  initialDraft,
  mergePatch,
  mergedQuantity,
  overrideFor,
  sameBatch,
  toNewItem,
  validateDraft,
  withEstimate,
  type Draft,
} from './reviewDraft';

const CODE = '5000157024671';
const TODAY = '2026-12-01';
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

const match = (fields: Partial<Item>) =>
  ({
    id: 'item-1',
    name: 'Baked Beans',
    location: 'fridge',
    expiry_kind: 'none',
    ...fields,
  }) as Item;

describe('initialDraft', () => {
  it('pre-fills name, type, pack size, usual place and an estimated date (Req 9.1, 4.1)', () => {
    expect(initialDraft(FOUND, [], RULES, TODAY)).toEqual({
      name: 'Baked Beans',
      category: 'tinned_food',
      location: 'pantry',
      quantity: '415',
      unit: 'g',
      expiry_date: '2027-12-01',
      expiry_kind: 'estimated',
      mode: 'new',
    });
  });

  it('prefers the user’s location, then the matching item’s', () => {
    const withLocation: LookupResult = {
      ...FOUND,
      details: { ...FOUND.details, location: 'freezer' },
    } as LookupResult;
    expect(initialDraft(withLocation, [match({})], RULES, TODAY).location).toBe('freezer');
    expect(initialDraft(FOUND, [match({ location: 'fridge' })], RULES, TODAY).location).toBe(
      'fridge',
    );
  });

  it('adds to an item at home only when the dates belong together (Req 9.4)', () => {
    const estimated = match({ expiry_kind: 'estimated', expiry_date: '2027-06-01' });
    expect(initialDraft(FOUND, [estimated], RULES, TODAY).mode).toBe('increment');
    const printed = match({ expiry_kind: 'best_before', expiry_date: '2027-06-01' });
    expect(initialDraft(FOUND, [printed], RULES, TODAY).mode).toBe('new');
  });

  it('starts empty with no date when nothing was found', () => {
    expect(initialDraft({ status: 'not_found' }, [], RULES, TODAY)).toMatchObject({
      name: '',
      category: '',
      location: 'pantry',
      quantity: '1',
      unit: '',
      expiry_date: '',
      expiry_kind: 'none',
    });
  });
});

describe('estimateFor and withEstimate', () => {
  it('uses the rule for the draft’s type and location (Req 4.1)', () => {
    expect(estimateFor({ category: 'milk', name: '', location: 'fridge' }, RULES, TODAY)).toBe(
      '2026-12-08',
    );
    expect(
      estimateFor({ category: '', name: 'Thing', location: 'fridge' }, RULES, TODAY),
    ).toBeUndefined();
  });

  it('guesses the type from a typed name when the product has none', () => {
    expect(estimateFor({ category: '', name: 'Oat milk', location: 'fridge' }, RULES, TODAY)).toBe(
      '2026-12-08',
    );
  });

  it('fills in the estimate, or clears the date when there is none', () => {
    const d = initialDraft({ status: 'not_found' }, [], RULES, TODAY);
    expect(withEstimate({ ...d, name: 'Milk', location: 'fridge' }, RULES, TODAY)).toMatchObject({
      expiry_date: '2026-12-08',
      expiry_kind: 'estimated',
    });
    expect(withEstimate({ ...d, name: 'Gadget' }, RULES, TODAY)).toMatchObject({
      expiry_date: '',
      expiry_kind: 'none',
    });
  });
});

describe('sameBatch', () => {
  it('belongs together with the same date, no dates, or two estimates', () => {
    const bb = { expiry_kind: 'best_before', expiry_date: '2027-01-01' } as const;
    expect(sameBatch(bb, bb)).toBe(true);
    expect(sameBatch({ expiry_kind: 'none' }, { expiry_kind: 'none', expiry_date: '' })).toBe(true);
    expect(
      sameBatch(
        { expiry_kind: 'estimated', expiry_date: '2027-01-01' },
        { expiry_kind: 'estimated', expiry_date: '2027-01-09' },
      ),
    ).toBe(true);
    expect(
      sameBatch({ expiry_kind: 'none' }, { expiry_kind: 'estimated', expiry_date: '2027-01-09' }),
    ).toBe(true);
  });

  it('keeps different pack dates apart, and a pack date apart from an estimate', () => {
    expect(
      sameBatch(
        { expiry_kind: 'best_before', expiry_date: '2027-01-01' },
        { expiry_kind: 'best_before', expiry_date: '2027-02-01' },
      ),
    ).toBe(false);
    expect(
      sameBatch(
        { expiry_kind: 'use_by', expiry_date: '2026-12-10' },
        { expiry_kind: 'estimated', expiry_date: '2026-12-08' },
      ),
    ).toBe(false);
    expect(
      sameBatch({ expiry_kind: 'none' }, { expiry_kind: 'use_by', expiry_date: '2026-12-08' }),
    ).toBe(false);
  });
});

describe('mergedQuantity and mergePatch', () => {
  it('adds the scanned amount when the units agree, otherwise one', () => {
    expect(mergedQuantity({ quantity: 415, unit: 'g' }, { quantity: '415', unit: 'g' })).toBe(830);
    expect(mergedQuantity({ quantity: 2, unit: 'tin' }, { quantity: '415', unit: 'g' })).toBe(3);
    expect(mergedQuantity({}, { quantity: '1', unit: '' })).toBe(1);
    expect(mergedQuantity({ quantity: 1 }, { quantity: '', unit: '' })).toBe(2);
  });

  it('keeps the earlier date so the reminder comes in time', () => {
    const d = initialDraft(FOUND, [], RULES, TODAY);
    const later = match({
      quantity: 415,
      unit: 'g',
      expiry_kind: 'estimated',
      expiry_date: '2028-01-01',
    });
    expect(mergePatch(later, d)).toEqual({
      quantity: 830,
      expiry_date: '2027-12-01',
      expiry_kind: 'estimated',
    });
    const earlier = match({
      quantity: 415,
      unit: 'g',
      expiry_kind: 'estimated',
      expiry_date: '2027-01-01',
    });
    expect(mergePatch(earlier, d)).toEqual({ quantity: 830 });
  });
});

const draft = (fields: Partial<Draft> = {}): Draft => ({
  ...initialDraft(FOUND, [], RULES, TODAY),
  ...fields,
});

describe('validateDraft', () => {
  it('needs a name, a sensible quantity and a date for a dated kind', () => {
    expect(validateDraft(draft())).toBeNull();
    expect(validateDraft(draft({ name: '  ' }))).toBe('name');
    expect(validateDraft(draft({ name: '' }), true)).toBeNull();
    expect(validateDraft(draft({ quantity: '-1' }))).toBe('quantity');
    expect(validateDraft(draft({ expiry_kind: 'use_by', expiry_date: '' }))).toBe('date');
  });
});

describe('toNewItem', () => {
  it('links the item to its barcode', () => {
    expect(
      toNewItem(
        CODE,
        draft({ name: ' Beans ', expiry_date: '2027-03-01', expiry_kind: 'best_before' }),
      ),
    ).toEqual({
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

  it('keeps an estimate marked as one (Req 4.2)', () => {
    expect(toNewItem(CODE, draft())).toMatchObject({
      expiry_date: '2027-12-01',
      expiry_kind: 'estimated',
    });
  });

  it('marks an item with no date as having none', () => {
    const item = toNewItem(
      CODE,
      draft({ quantity: '', unit: '', category: '', expiry_kind: 'none', expiry_date: '' }),
    );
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
    const initial = initialDraft({ status: 'not_found' }, [], RULES, TODAY);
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
