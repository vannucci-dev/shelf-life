import { describe, expect, it } from 'vitest';
import { nameSimilarity, scoreDate, scoreItems, totals, type Expected } from './score';

describe('nameSimilarity', () => {
  it.each([
    ['Semi-skimmed milk', 'Milk, semi skimmed', 1],
    ['Chopped tomatoes', 'Chopped tomato', 1],
    ['Milk', 'Semi-skimmed milk', 1],
    ['Cheddar cheese', 'Greek yoghurt', 0],
  ])('%s ~ %s = %d', (a, b, expected) => {
    expect(nameSimilarity(a, b)).toBe(expected);
  });

  it('gives partial credit for some shared words', () => {
    expect(nameSimilarity('Smoked salmon slices', 'Smoked mackerel fillets')).toBeCloseTo(0.2);
  });
});

describe('scoreItems', () => {
  it('matches by name and checks each date', () => {
    const score = scoreItems(
      [
        { name: 'Semi-skimmed milk', expiry_date: '2026-12-09' },
        { name: 'Cheddar', expiry_date: '2027-01-10' },
        { name: 'Butter', expiry_date: null },
      ],
      [
        { name: 'Milk', expiry_date: '2026-12-09' },
        { name: 'Mature cheddar', expiry_date: '2027-01-11' },
        { name: 'Ketchup', expiry_date: null },
      ],
    );
    expect(score).toMatchObject({
      namesFound: 2,
      namesExpected: 3,
      namesPredicted: 3,
      datesCorrect: 1,
      datesChecked: 2,
    });
    expect(score.misses).toEqual([
      '"Cheddar": date 2027-01-11, expected 2027-01-10',
      'missing "Butter"',
      'extra "Ketchup"',
    ]);
  });

  it('uses each predicted item once', () => {
    const score = scoreItems(
      [
        { name: 'Milk', expiry_date: null },
        { name: 'Milk', expiry_date: null },
      ],
      [{ name: 'Milk', expiry_date: null }],
    );
    expect(score.namesFound).toBe(1);
  });
});

describe('totals', () => {
  it('counts failed photos as all missed', () => {
    const expected: Expected[] = [
      { mode: 'items', items: [{ name: 'Milk', expiry_date: '2026-12-09' }] },
      { mode: 'date', expiry_date: '2027-03-31' },
      { mode: 'date', expiry_date: null },
    ];
    const scores = [
      scoreItems(expected[0]!.mode === 'items' ? expected[0]!.items : [], [
        { name: 'Milk', expiry_date: '2026-12-09' },
      ]),
      null,
      scoreDate(null, null),
    ];
    expect(totals(scores, expected)).toEqual({
      photos: 3,
      failed: 1,
      nameRecall: 1,
      namePrecision: 1,
      dateAccuracy: 2 / 3,
    });
  });
});
