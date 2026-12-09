import { describe, expect, it } from 'vitest';
import { SHELF_LIFE_RULES } from '../domain';
import {
  applyReadDate,
  draftFromExtracted,
  editDraft,
  manualDraft,
  toNewItem,
  validateDraft,
} from './photoDraft';
import type { ExtractedItem } from './remote';

const TODAY = '2026-12-04';
const rules = SHELF_LIFE_RULES;

function extracted(overrides: Partial<ExtractedItem> = {}): ExtractedItem {
  return {
    name: 'Semi-skimmed milk',
    brand: 'Cravendale',
    category: 'milk',
    quantity: 2,
    unit: 'L',
    expiry_date: '2026-12-10',
    expiry_kind: 'use_by',
    expiry_text: 'USE BY 10 DEC',
    suggested_location: 'fridge',
    confidence: { name: 0.95, expiry_date: 0.9 },
    ...overrides,
  };
}

describe('draftFromExtracted', () => {
  it('keeps a printed date and flags nothing when confident (Req 2.1)', () => {
    const d = draftFromExtracted(extracted(), rules, TODAY);
    expect(d).toMatchObject({
      name: 'Semi-skimmed milk',
      category: 'milk',
      location: 'fridge',
      quantity: '2',
      unit: 'L',
      expiry_date: '2026-12-10',
      expiry_kind: 'use_by',
      auto_estimate: false,
      flagged: { name: false, expiry_date: false },
    });
  });

  it('flags fields read with confidence under 0.7 (Req 2.3)', () => {
    const d = draftFromExtracted(
      extracted({ confidence: { name: 0.5, expiry_date: 0.69 } }),
      rules,
      TODAY,
    );
    expect(d.flagged).toEqual({ name: true, expiry_date: true });
    const atThreshold = draftFromExtracted(
      extracted({ confidence: { name: 0.7, expiry_date: 0.7 } }),
      rules,
      TODAY,
    );
    expect(atThreshold.flagged).toEqual({ name: false, expiry_date: false });
  });

  it('estimates a missing date from the type and marks it estimated (Req 2.4)', () => {
    const d = draftFromExtracted(
      extracted({
        expiry_date: null,
        expiry_kind: 'none',
        expiry_text: null,
        confidence: { name: 0.9, expiry_date: 0 },
      }),
      rules,
      TODAY,
    );
    expect(d).toMatchObject({
      expiry_date: '2026-12-11',
      expiry_kind: 'estimated',
      auto_estimate: true,
    });
    // A missing date is not a low-confidence date.
    expect(d.flagged.expiry_date).toBe(false);
  });

  it('leaves the date empty when the type has no rule, and drops unknown types', () => {
    const d = draftFromExtracted(
      extracted({ name: 'Gochujang', category: 'mystery', expiry_date: null, expiry_kind: 'none' }),
      rules,
      TODAY,
    );
    expect(d.category).toBe('');
    expect(d.expiry_date).toBe('');
  });

  it('guesses the type from the name when the model gives none, so a date can be estimated', () => {
    const d = draftFromExtracted(
      extracted({ name: 'Broccoli', category: null, expiry_date: null, expiry_kind: 'none' }),
      rules,
      TODAY,
    );
    expect(d.category).toBe('vegetables');
    expect(d.expiry_kind).toBe('estimated');
  });

  it('files stock under its own type, in the pantry', () => {
    const d = draftFromExtracted(
      extracted({
        name: 'Beef stock pots',
        category: 'stock',
        suggested_location: 'pantry',
        expiry_date: null,
        expiry_kind: 'none',
      }),
      rules,
      TODAY,
    );
    expect(d).toMatchObject({ category: 'stock', expiry_kind: 'estimated' });
  });
});

describe('editDraft', () => {
  const estimated = () =>
    draftFromExtracted(extracted({ expiry_date: null, expiry_kind: 'none' }), rules, TODAY);

  it('clears a flag once the user edits that field', () => {
    const d = draftFromExtracted(
      extracted({ confidence: { name: 0.2, expiry_date: 0.2 } }),
      rules,
      TODAY,
    );
    const named = editDraft(d, { name: 'Whole milk' }, rules, TODAY);
    expect(named.flagged).toEqual({ name: false, expiry_date: true });
    const dated = editDraft(named, { expiry_date: '2026-12-12' }, rules, TODAY);
    expect(dated.flagged.expiry_date).toBe(false);
  });

  it('re-estimates an estimated date when the location changes (Req 2.6)', () => {
    const d = estimated();
    const frozen = editDraft(d, { location: 'pantry' }, rules, TODAY);
    // Milk has no pantry rule, so there is nothing to estimate.
    expect(frozen.expiry_date).toBe('');
    const back = editDraft(frozen, { location: 'fridge' }, rules, TODAY);
    expect(back).toMatchObject({ expiry_date: '2026-12-11', expiry_kind: 'estimated' });
  });

  it('keeps a date the user typed when the type changes', () => {
    const typed = editDraft(estimated(), { expiry_date: '2026-12-20' }, rules, TODAY);
    const changed = editDraft(typed, { category: 'cream' }, rules, TODAY);
    expect(changed.expiry_date).toBe('2026-12-20');
  });

  it('moves a draft with no type to where the chosen type lives', () => {
    const d = manualDraft('fridge');
    expect(editDraft(d, { category: 'tinned_food' }, rules, TODAY)).toMatchObject({
      location: 'pantry',
      expiry_date: '2028-12-03',
      expiry_kind: 'estimated',
    });
  });
});

describe('saving', () => {
  it('needs a name and a sensible quantity', () => {
    expect(validateDraft(manualDraft())).toBe('name');
    expect(validateDraft({ ...manualDraft(), name: 'Eggs', quantity: '-1' })).toBe('quantity');
    expect(validateDraft({ ...manualDraft(), name: 'Eggs', quantity: '6' })).toBeNull();
  });

  it('becomes a photo item with the confidence and thumbnail (Req 2.7, 8.1)', () => {
    const d = draftFromExtracted(extracted(), rules, TODAY);
    expect(toNewItem(d, 'user/abc-thumb.jpg')).toEqual({
      name: 'Semi-skimmed milk',
      location: 'fridge',
      source: 'photo',
      category: 'milk',
      quantity: 2,
      unit: 'L',
      expiry_date: '2026-12-10',
      expiry_kind: 'use_by',
      extraction_confidence: { name: 0.95, expiry_date: 0.9 },
      thumbnail_path: 'user/abc-thumb.jpg',
    });
    expect(toNewItem({ ...manualDraft('pantry'), name: 'Rice' })).toEqual({
      name: 'Rice',
      location: 'pantry',
      source: 'photo',
      expiry_kind: 'none',
    });
  });
});

describe('applyReadDate', () => {
  it('uses a read date and says when it is unsure', () => {
    expect(
      applyReadDate({
        expiry_date: '2027-03-31',
        expiry_kind: 'best_before',
        expiry_text: 'BBE MAR 27',
        confidence: 0.5,
      }),
    ).toEqual({ expiry_date: '2027-03-31', expiry_kind: 'best_before', low: true });
    expect(
      applyReadDate({ expiry_date: null, expiry_kind: 'none', expiry_text: null, confidence: 0 }),
    ).toBeNull();
  });
});
