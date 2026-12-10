import { describe, expect, it } from 'vitest';
import { normaliseQuantity, quantityStep, unitOptions, usedShortcuts } from './units';

describe('normaliseQuantity', () => {
  it.each([
    [75, 'Gr', 75, 'g'],
    [1, 'Bag', 1, 'bag'],
    [1, 'lt', 1, 'L'],
    [33, 'cl', 330, 'ml'],
    [2, 'cans', 2, 'tin'],
    [6, 'pcs', 6, 'pieces'],
    [500, 'mg', 0.5, 'g'],
  ])('%s %s → %s %s', (quantity, unit, q, u) => {
    expect(normaliseQuantity(quantity, unit)).toEqual({ quantity: q, unit: u });
  });

  it('keeps a unit it cannot read, and drops an empty one', () => {
    expect(normaliseQuantity(3, 'sprigs')).toEqual({ quantity: 3, unit: 'sprigs' });
    expect(normaliseQuantity(3, '  ')).toEqual({ quantity: 3, unit: null });
    expect(normaliseQuantity(undefined, 'Gr')).toEqual({ quantity: undefined, unit: 'g' });
  });
});

describe('unitOptions', () => {
  it('lists the fixed units, plus an older item’s own unit', () => {
    expect(unitOptions().map((o) => o.id)).toContain('kg');
    expect(unitOptions('g').some((o) => o.id === 'sprigs')).toBe(false);
    expect(unitOptions('sprigs').at(-1)).toEqual({ id: 'sprigs', label: 'sprigs' });
  });
});

describe('quantityStep', () => {
  it.each([
    [450, 'g', 50],
    [75, 'Gr', 10],
    [1, 'L', 0.1],
    [2, 'kg', 0.2],
    [0, 'g', 10],
    [6, 'pieces', 1],
    [3, undefined, 1],
    [2, 'jar', 1],
  ])('%s %s steps by %s', (quantity, unit, step) => {
    expect(quantityStep(quantity, unit)).toBe(step);
  });
});

describe('usedShortcuts', () => {
  it('offers quarters of a weighed pack', () => {
    expect(usedShortcuts(450, 'g')).toEqual([
      { label: '¼ · 113 g', amount: 113 },
      { label: '½ · 225 g', amount: 225 },
      { label: '¾ · 338 g', amount: 338 },
      { label: 'All', amount: 450 },
    ]);
  });

  it('offers 1 and 2 of things you count', () => {
    expect(usedShortcuts(6, 'pieces').map((s) => s.label)).toEqual(['1', '2', 'All']);
    expect(usedShortcuts(1, undefined).map((s) => s.label)).toEqual(['All']);
    expect(usedShortcuts(0, 'g')).toEqual([]);
  });
});
