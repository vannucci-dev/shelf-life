import { describe, expect, it } from 'vitest';
import { guessCategory } from './guessCategory';
import { SHELF_LIFE_RULES } from './shelfLifeRules';

describe('guessCategory', () => {
  it('reads the kind of food from the name', () => {
    expect(guessCategory('Leftover curry')).toBe('leftovers');
    expect(guessCategory('Semi-skimmed milk')).toBe('milk');
    expect(guessCategory('Broccoli')).toBe('vegetables');
    expect(guessCategory('Smoked salmon')).toBe('smoked_fish');
    expect(guessCategory('Free range eggs')).toBe('eggs');
  });

  it('matches whole words only', () => {
    expect(guessCategory('Peashoots')).toBeUndefined();
    expect(guessCategory('Buttermilk')).toBeUndefined();
  });

  it('gives no guess for unknown or empty names', () => {
    expect(guessCategory('Gochujang')).toBeUndefined();
    expect(guessCategory('  ')).toBeUndefined();
  });

  it('only guesses categories that have a shelf-life rule', () => {
    const known = new Set(SHELF_LIFE_RULES.map((r) => r.category));
    const samples = [
      'curry',
      'rocket',
      'basil',
      'kale',
      'grapes',
      'onion',
      'leek',
      'mango',
      'ice cream',
      'peas',
      'duck',
      'mince',
      'ham',
      'bacon',
      'kippers',
      'cod',
      'milk',
      'cream',
      'yogurt',
      'feta',
      'cheddar',
      'butter',
      'egg',
      'hummus',
      'tofu',
      'pesto',
      'loaf',
      'juice',
    ];
    for (const s of samples) expect(known.has(guessCategory(s)!), s).toBe(true);
  });
});
