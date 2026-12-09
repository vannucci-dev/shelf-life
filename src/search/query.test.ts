import { describe, expect, it } from 'vitest';
import { addDays, type Item } from '../domain';
import { filterItems, groupDuplicates, sortItems } from './query';

const today = '2026-12-01';
let n = 0;
function item(name: string, extra: Partial<Item> = {}): Item {
  n += 1;
  return {
    id: `id-${n}`,
    name,
    owner_id: 'local',
    created_at: `2026-11-${String(10 + n).padStart(2, '0')}T10:00:00.000Z`,
    updated_at: '2026-12-01T10:00:00.000Z',
    location: 'pantry',
    expiry_kind: 'best_before',
    source: 'manual',
    status: 'active',
    ...extra,
  };
}
const dated = (name: string, offset: number, extra: Partial<Item> = {}) => {
  const date = addDays(today, offset);
  return item(name, { expiry_date: date, effective_expiry: date, ...extra });
};
const names = (items: readonly Item[]) => items.map((i) => i.name);

describe('filterItems (Req 6.2)', () => {
  const items = [
    dated('Old milk', -1, { location: 'fridge', expiry_kind: 'use_by' }),
    dated('Crackers', -2),
    dated('Yoghurt', 2, { location: 'fridge' }),
    dated('Rice', 60),
    item('Cumin', { location: 'spice_rack', expiry_kind: 'none' }),
    item('Bread'),
  ];

  it('filters by location', () => {
    expect(names(filterItems(items, { location: 'fridge', status: 'all' }, today, 3))).toEqual([
      'Old milk',
      'Yoghurt',
    ]);
  });

  it('filters by expiry status, with undated items under "No date"', () => {
    const by = (status: 'expired' | 'past_best_before' | 'expiring_soon' | 'fresh' | 'none') =>
      names(filterItems(items, { location: 'all', status }, today, 3));
    expect(by('expired')).toEqual(['Old milk']);
    expect(by('past_best_before')).toEqual(['Crackers']);
    expect(by('expiring_soon')).toEqual(['Yoghurt']);
    expect(by('fresh')).toEqual(['Rice']);
    expect(by('none')).toEqual(['Cumin', 'Bread']);
  });

  it('combines both filters', () => {
    expect(filterItems(items, { location: 'pantry', status: 'expired' }, today, 3)).toEqual([]);
  });
});

describe('sortItems (Req 6.2)', () => {
  const items = [
    dated('banana', 5),
    item('Apple'),
    dated('Cheese', 1),
    dated('apple', 3),
    item('item 10'),
    item('item 9'),
  ];

  it('sorts by expiry, soonest first and undated last', () => {
    expect(names(sortItems(items, 'expiry'))).toEqual([
      'Cheese',
      'apple',
      'banana',
      'Apple',
      'item 9',
      'item 10',
    ]);
  });

  it('sorts by name ignoring case, numbers in order, soonest first within a name', () => {
    expect(names(sortItems(items, 'name'))).toEqual([
      'apple',
      'Apple',
      'banana',
      'Cheese',
      'item 9',
      'item 10',
    ]);
  });

  it('sorts by date added, newest first', () => {
    expect(names(sortItems(items, 'added'))).toEqual(names([...items].reverse()));
  });
});

describe('groupDuplicates (Req 6.3)', () => {
  it('groups entries whose names differ only by case, accents or spacing', () => {
    const items = [
      dated('Milk', 1, { quantity: 1 }),
      dated('Eggs', 2),
      dated('milk ', 4, { quantity: 2 }),
      item('Crème fraîche'),
      item('creme  fraiche'),
    ];
    const groups = groupDuplicates(items);
    expect(groups.map((g) => [g.name, g.items.length])).toEqual([
      ['Milk', 2],
      ['Eggs', 1],
      ['Crème fraîche', 2],
    ]);
    expect(groups[0]!.items.map((i) => i.quantity)).toEqual([1, 2]);
  });
});
