import { describe, expect, it } from 'vitest';
import { digestMessage } from './message';

describe('digest message', () => {
  it('groups items by how soon they expire and opens Use soon', () => {
    const message = digestMessage(
      [
        { name: 'Milk', expires: '2026-12-05' },
        { name: 'Yogurt', expires: '2026-12-07' },
        { name: 'Spinach', expires: '2026-12-08' },
        { name: 'Eggs', expires: '2026-12-10' },
      ],
      4,
      '2026-12-07',
    );
    expect(message).toEqual({
      title: '4 items to use soon',
      body: 'Expired: Milk\nToday: Yogurt\nTomorrow: Spinach\nSoon: Eggs',
      url: '/use-soon',
      tag: 'daily-digest',
    });
  });

  it('keeps a best-before within its 7-day grace out of Expired (design §3)', () => {
    const message = digestMessage(
      [
        { name: 'Ham', expires: '2026-12-06', expired: true },
        { name: 'Crackers', expires: '2026-12-01', expired: false },
        { name: 'Milk', expires: '2026-12-08', expired: false },
      ],
      3,
      '2026-12-07',
    );
    expect(message.body).toBe('Expired: Ham\nPast best before: Crackers\nTomorrow: Milk');
  });

  it('says "1 item" for a single item', () => {
    const message = digestMessage([{ name: 'Cream', expires: '2026-12-07' }], 1, '2026-12-07');
    expect(message.title).toBe('1 item to use soon');
    expect(message.body).toBe('Today: Cream');
  });

  it('names the first five and counts the rest', () => {
    const items = Array.from({ length: 7 }, (_, i) => ({
      name: `Item ${i}`,
      expires: '2026-12-09',
    }));
    const message = digestMessage(items, 42, '2026-12-07');
    expect(message.title).toBe('42 items to use soon');
    expect(message.body).toBe('Soon: Item 0, Item 1, Item 2, Item 3, Item 4\n+37 more');
  });

  it('shortens very long names', () => {
    const message = digestMessage(
      [{ name: 'x'.repeat(100), expires: '2026-12-09' }],
      1,
      '2026-12-07',
    );
    expect(message.body).toBe(`Soon: ${'x'.repeat(39)}…`);
  });

  it('counts days across a month and year end', () => {
    const message = digestMessage([{ name: 'Ham', expires: '2027-01-01' }], 1, '2026-12-31');
    expect(message.body).toBe('Tomorrow: Ham');
  });

  it('ends with a recipe idea and its source when there is one (Req 10.8, 10.9)', () => {
    const message = digestMessage([{ name: 'Milk', expires: '2026-12-07' }], 1, '2026-12-07', {
      title: 'Rice pudding',
      source_name: 'RecipeTin Eats',
      source_url: 'https://www.recipetineats.com/rice-pudding/',
    });
    expect(message.body).toBe('Today: Milk\nIdea: Rice pudding (RecipeTin Eats)');
    expect(message.url).toBe('/use-soon');
  });
});
