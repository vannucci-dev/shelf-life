import { describe, expect, it } from 'vitest';
import type { SavedRecipe } from '../domain';
import type { CompactItem } from './compactInventory';
import { isStaple, savedAsSuggestion } from './savedMatch';

function item(id: string, name: string, over: Partial<CompactItem> = {}): CompactItem {
  return {
    id,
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

const recipe = {
  id: 'r1',
  title: 'Spinach pie',
  ingredients: [
    { name: 'spinach', quantity: '200 g' },
    { name: 'eggs', quantity: '2' },
    { name: 'olive oil' },
    { name: 'filo pastry' },
  ],
  steps: [],
  tags: [],
  source: 'url',
  source_url: 'https://www.jamieoliver.com/recipes/pie',
  minutes: 40,
} as unknown as SavedRecipe;

describe('savedAsSuggestion', () => {
  it('matches ingredient names to today’s food, with staples always there', () => {
    const items = [
      item('s', 'Baby spinach', { expiring: true, days_left: 1 }),
      item('e', 'Egg', { quantity: 6 }),
    ];
    const idea = savedAsSuggestion(recipe, items);
    expect(idea.ingredients.map((i) => [i.name, i.status, i.item_id])).toEqual([
      ['spinach', 'have', 's'],
      ['eggs', 'have', 'e'],
      ['olive oil', 'staple', null],
      ['filo pastry', 'missing', null],
    ]);
    expect(idea.uses_items).toEqual(['s', 'e']);
    expect(idea.expiring_items).toEqual(['s']);
    expect(idea.source_name).toBe('jamieoliver.com');
    expect(idea.minutes).toBe(40);
  });

  it('counts nothing as had when the kitchen is empty', () => {
    const idea = savedAsSuggestion(recipe, []);
    expect(idea.uses_items).toEqual([]);
    expect(idea.missing).toEqual(['spinach', 'eggs', 'filo pastry']);
  });

  it('knows the staples', () => {
    expect(isStaple('Olive oil')).toBe(true);
    expect(isStaple('salt and pepper')).toBe(true);
    expect(isStaple('flour')).toBe(false);
  });
});
