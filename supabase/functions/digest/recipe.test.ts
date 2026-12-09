import { describe, expect, it } from 'vitest';
import { pickDigestRecipe } from './recipe';

function recipe(title: string, uses: string[], url = `https://www.jamieoliver.com/${title}`) {
  return { title, source_name: 'Jamie Oliver', source_url: url, uses_items: uses, missing: [] };
}

describe('pickDigestRecipe', () => {
  it('picks the cached recipe using the most of the digest items', () => {
    const rows = [
      {
        created_at: '2026-12-07T10:00:00Z',
        recipes: [recipe('a', ['rice']), recipe('b', ['milk', 'eggs']), recipe('c', ['milk'])],
      },
    ];
    expect(pickDigestRecipe(rows, ['milk', 'eggs'])).toEqual({
      title: 'b',
      source_name: 'Jamie Oliver',
      source_url: 'https://www.jamieoliver.com/b',
    });
  });

  it('keeps the cached ranking on a tie', () => {
    const rows = [
      { created_at: 'x', recipes: [recipe('first', ['milk']), recipe('second', ['milk'])] },
    ];
    expect(pickDigestRecipe(rows, ['milk'])?.title).toBe('first');
  });

  it('never suggests a recipe that uses an expired item (Req 10.10)', () => {
    const rows = [
      { recipes: [recipe('with-ham', ['ham', 'eggs']), recipe('eggs-only', ['eggs'])] },
    ];
    expect(pickDigestRecipe(rows, ['ham', 'eggs'], ['ham'])?.title).toBe('eggs-only');
    expect(
      pickDigestRecipe([{ recipes: [recipe('with-ham', ['ham'])] }], ['ham'], ['ham']),
    ).toBeNull();
  });

  it('prefers the newest answer, falling back to older ones', () => {
    const rows = [
      { created_at: 'new', recipes: [recipe('new', ['rice'])] },
      { created_at: 'old', recipes: [recipe('old', ['milk', 'eggs'])] },
    ];
    expect(pickDigestRecipe(rows, ['rice', 'milk', 'eggs'])?.title).toBe('new');
    expect(pickDigestRecipe(rows, ['milk'])?.title).toBe('old');
  });

  it('never suggests anything without a cached recipe that uses the items', () => {
    const rows = [{ created_at: 'x', recipes: [recipe('a', ['rice'])] }];
    expect(pickDigestRecipe(rows, ['milk'])).toBeNull();
    expect(pickDigestRecipe(rows, [])).toBeNull();
    expect(pickDigestRecipe([], ['rice'])).toBeNull();
  });

  it('skips malformed entries and links that are not https', () => {
    const rows = [
      {
        created_at: 'x',
        recipes: [
          null,
          { title: 'no link', uses_items: ['milk'] },
          recipe('insecure', ['milk'], 'http://example.test/x'),
          recipe('ok', ['milk']),
        ],
      },
      { created_at: 'y', recipes: 'not a list' },
    ];
    expect(pickDigestRecipe(rows, ['milk'])?.title).toBe('ok');
  });
});
