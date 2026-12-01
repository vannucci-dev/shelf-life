import { describe, expect, it } from 'vitest';
import type { Item } from '../domain';
import { ItemSearchIndex } from './searchIndex';

function item(id: string, name: string, updated_at = '2026-12-01T10:00:00.000Z'): Item {
  return {
    id,
    name,
    owner_id: 'local',
    created_at: '2026-12-01T10:00:00.000Z',
    updated_at,
    location: 'pantry',
    expiry_kind: 'none',
    source: 'manual',
    status: 'active',
  };
}

const ids = (set: Set<string> | null) => (set ? [...set].sort() : null);

describe('ItemSearchIndex (Req 6.1)', () => {
  const index = new ItemSearchIndex();
  index.sync([
    item('1', 'Chopped tomatoes'),
    item('2', 'Cherry Tomatoes'),
    item('3', 'Green pesto'),
    item('4', 'Pesto'),
    item('5', 'Jalapeño peppers'),
    item('6', 'Milk'),
  ]);

  it('matches partial words, ignoring case', () => {
    expect(ids(index.search('tom'))).toEqual(['1', '2']);
    expect(ids(index.search('TOMATO'))).toEqual(['1', '2']);
    expect(ids(index.search('cherry tom'))).toEqual(['2']);
  });

  it('needs every word to match', () => {
    expect(ids(index.search('pesto'))).toEqual(['3', '4']);
    expect(ids(index.search('green pesto'))).toEqual(['3']);
  });

  it('ignores accents and tolerates one typo in longer words', () => {
    expect(ids(index.search('jalapeno'))).toEqual(['5']);
    expect(ids(index.search('tomatos'))).toEqual(['1', '2']);
  });

  it('does not loosen short words', () => {
    expect(ids(index.search('mil'))).toEqual(['6']);
    expect(ids(index.search('mlk'))).toEqual([]);
  });

  it('returns null for a blank query', () => {
    expect(index.search('')).toBeNull();
    expect(index.search('   ')).toBeNull();
  });
});

describe('ItemSearchIndex.sync', () => {
  it('adds, renames and removes entries to match the latest items', () => {
    const index = new ItemSearchIndex();
    index.sync([item('1', 'Rice'), item('2', 'Pasta')]);
    expect(ids(index.search('rice'))).toEqual(['1']);

    // Renamed (newer updated_at), one removed, one added.
    index.sync([item('1', 'Basmati rice', '2026-12-01T11:00:00.000Z'), item('3', 'Penne')]);
    expect(index.size).toBe(2);
    expect(ids(index.search('basmati'))).toEqual(['1']);
    expect(ids(index.search('pasta'))).toEqual([]);
    expect(ids(index.search('penne'))).toEqual(['3']);
  });

  it('skips entries whose version has not changed', () => {
    const index = new ItemSearchIndex();
    index.sync([item('1', 'Rice')]);
    // Same updated_at: treated as unchanged, so the stale name stays until the item is written.
    index.sync([item('1', 'Not rice')]);
    expect(ids(index.search('rice'))).toEqual(['1']);
  });
});
