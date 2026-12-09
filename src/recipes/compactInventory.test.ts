import { describe, expect, it } from 'vitest';
import { addDays, type Item } from '../domain';
import { toCompactInventory } from './compactInventory';

const today = '2026-12-07';

function item(overrides: Partial<Item>): Item {
  return {
    id: crypto.randomUUID(),
    owner_id: 'local',
    created_at: '2026-12-01T10:00:00.000Z',
    updated_at: '2026-12-01T10:00:00.000Z',
    name: 'Thing',
    location: 'fridge',
    expiry_kind: 'none',
    source: 'manual',
    status: 'active',
    ...overrides,
  };
}

describe('toCompactInventory', () => {
  it('sends what a cook needs, with days left and whether it is expiring', () => {
    const milk = item({
      name: 'Milk',
      quantity: 1,
      unit: 'L',
      category: 'dairy_milk',
      expiry_kind: 'use_by',
      expiry_date: addDays(today, 2),
      effective_expiry: addDays(today, 1),
      opened_at: today,
    });
    expect(toCompactInventory([milk], today, 3)).toEqual([
      {
        id: milk.id,
        name: 'Milk',
        category: 'dairy_milk',
        location: 'fridge',
        quantity: 1,
        unit: 'L',
        days_left: 1,
        expiring: true,
        opened: true,
      },
    ]);
  });

  it('leaves out expired food, used-up and finished items (Req 10.10)', () => {
    const list = [
      item({ name: 'Old chicken', expiry_kind: 'use_by', expiry_date: addDays(today, -1) }),
      item({ name: 'Ancient rice', expiry_kind: 'best_before', expiry_date: addDays(today, -8) }),
      item({ name: 'Old crackers', expiry_kind: 'best_before', expiry_date: addDays(today, -5) }),
      item({ name: 'Empty jar', quantity: 0 }),
      item({ name: 'Eaten', status: 'consumed' }),
      item({ name: 'Cumin', location: 'spice_rack' }),
    ];
    const result = toCompactInventory(list, today, 3);
    expect(result.map((i) => i.name)).toEqual(['Old crackers', 'Cumin']);
    expect(result[0]).toMatchObject({ days_left: -5, expiring: true });
    expect(result[1]).toMatchObject({ days_left: null, expiring: false });
  });
});
