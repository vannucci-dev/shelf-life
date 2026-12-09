import { describe, expect, it } from 'vitest';
import type { Item } from '../domain';
import { describeExpiry } from './describeExpiry';
import { addedWhen, expiryBanner, formatQuantity, pillFor } from './itemText';

const TODAY = '2026-12-08';

function item(patch: Partial<Item>): Item {
  return {
    id: 'i',
    owner_id: 'local',
    created_at: '2026-12-08T09:14:00',
    updated_at: '2026-12-08T09:14:00',
    name: 'Milk',
    location: 'fridge',
    expiry_kind: 'none',
    source: 'manual',
    status: 'active',
    ...patch,
  };
}

const pill = (patch: Partial<Item>) => pillFor(describeExpiry(item(patch), TODAY, 3), TODAY);

describe('pillFor (Inventory board)', () => {
  it('counts days, then shows the month, and names past dates', () => {
    expect(pill({ expiry_date: '2026-12-09', expiry_kind: 'use_by' })).toEqual({
      tone: 'soon',
      text: '1 day',
    });
    expect(pill({ expiry_date: '2026-12-14', expiry_kind: 'use_by' })).toEqual({
      tone: 'fresh',
      text: '6 days',
    });
    expect(pill({ expiry_date: '2027-03-01', expiry_kind: 'best_before' })).toEqual({
      tone: 'fresh',
      text: 'Mar 2027',
    });
    expect(pill({ expiry_date: '2026-12-06', expiry_kind: 'use_by' })).toEqual({
      tone: 'expired',
      text: 'Expired',
    });
    expect(pill({ expiry_date: '2026-12-06', expiry_kind: 'best_before' })).toEqual({
      tone: 'soon',
      text: 'Past best before',
    });
    expect(pill({})).toBeNull();
  });
});

describe('formatQuantity', () => {
  it('joins the unit, and is empty without a quantity', () => {
    expect(formatQuantity({ quantity: 500, unit: 'g' })).toBe('500 g');
    expect(formatQuantity({ quantity: 2 })).toBe('2');
    expect(formatQuantity({})).toBeNull();
  });
});

describe('expiryBanner (ItemDetail board)', () => {
  it('says the date in words and why it moved', () => {
    const opened = expiryBanner(
      item({
        expiry_date: '2026-12-12',
        expiry_kind: 'use_by',
        category: 'milk',
        opened_at: '2026-12-07',
      }),
      TODAY,
      3,
    );
    expect(opened).toMatchObject({ sub: 'Opened, so we moved the date forward' });
    expect(opened.title).toMatch(/^Use by /);

    const plain = expiryBanner(
      item({ expiry_date: '2026-12-09', expiry_kind: 'use_by' }),
      TODAY,
      3,
    );
    expect(plain).toMatchObject({ tone: 'soon', title: 'Use by tomorrow, 9 Dec', sub: null });

    expect(
      expiryBanner(item({ expiry_date: '2026-12-06', expiry_kind: 'best_before' }), TODAY, 3),
    ).toMatchObject({
      tone: 'soon',
      past: true,
      sub: 'Usually still fine. Check it before eating',
    });
    expect(expiryBanner(item({}), TODAY, 3)).toMatchObject({ tone: 'none', title: 'No date' });
  });
});

describe('addedWhen', () => {
  it('says today, yesterday or the date', () => {
    expect(addedWhen('2026-12-08T09:14:00', TODAY)).toBe('today at 9:14');
    expect(addedWhen('2026-12-07T18:02:00', TODAY)).toBe('yesterday at 18:02');
    expect(addedWhen('2026-12-03T18:02:00', TODAY)).toBe('on 3 Dec');
  });
});
