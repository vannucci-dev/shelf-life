import { describe, expect, it } from 'vitest';
import type { Item } from '../domain';
import { splitHome } from './homeItems';

const today = '2026-12-08';
let n = 0;
const item = (name: string, extra: Partial<Item>): Item =>
  ({
    id: `id-${++n}`,
    owner_id: 'local',
    name,
    location: 'fridge',
    expiry_kind: 'use_by',
    source: 'manual',
    status: 'active',
    created_at: '2026-12-01T10:00:00.000Z',
    updated_at: '2026-12-01T10:00:00.000Z',
    ...extra,
  }) as Item;

describe('splitHome (Req 3.2, design §3)', () => {
  it('puts due and past-best-before items in the hero, expired ones apart', () => {
    const items = [
      item('Oats', { expiry_kind: 'best_before', expiry_date: '2026-11-30' }),
      item('Chicken', { expiry_date: '2026-12-06' }),
      item('Crackers', { expiry_kind: 'best_before', expiry_date: '2026-12-02' }),
      item('Milk', { expiry_date: '2026-12-09' }),
      item('Peas', { expiry_kind: 'best_before', expiry_date: '2026-12-11' }),
      item('Yoghurt', { expiry_date: '2026-12-14' }),
      item('Rice', { expiry_kind: 'best_before', expiry_date: '2027-06-01' }),
      item('Cumin', { expiry_kind: 'none' }),
    ];
    const { due, expired, nextUp } = splitHome(items, today, 3);
    expect(due.map((i) => i.name)).toEqual(['Crackers', 'Milk', 'Peas']);
    expect(expired.map((i) => i.name)).toEqual(['Oats', 'Chicken']);
    expect(nextUp?.name).toBe('Yoghurt');
  });

  it('has no next item when nothing later is dated', () => {
    expect(splitHome([item('Salt', { expiry_kind: 'none' })], today, 3).nextUp).toBeNull();
  });
});
