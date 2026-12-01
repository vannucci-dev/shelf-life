import MiniSearch from 'minisearch';
import type { Item } from '../domain';
import { normaliseName } from './normalise';

type IndexedItem = Pick<Item, 'id' | 'name'>;

/**
 * A MiniSearch index over item names (Req 6.1, design §6).
 *
 * Matching ignores case and accents, treats every query word as a prefix
 * ("tom" finds "Tomatoes"), allows one typo in longer words, and needs every
 * word to match ("green pesto" does not return plain "Pesto").
 *
 * `sync` brings the index in line with a fresh list of items, touching only
 * entries that were added, edited or removed since the last call.
 */
export class ItemSearchIndex {
  private readonly index = new MiniSearch<IndexedItem>({
    fields: ['name'],
    processTerm: (term) => normaliseName(term) || null,
    searchOptions: {
      prefix: true,
      fuzzy: (term) => (term.length >= 5 ? 1 : false),
      combineWith: 'AND',
    },
  });

  /** Item id → `updated_at` of the version in the index. */
  private readonly versions = new Map<string, string>();

  sync(items: readonly Item[]): void {
    const seen = new Set<string>();
    for (const item of items) {
      seen.add(item.id);
      const indexed = this.versions.get(item.id);
      if (indexed === item.updated_at) continue;
      const doc = { id: item.id, name: item.name };
      if (indexed === undefined) this.index.add(doc);
      else this.index.replace(doc);
      this.versions.set(item.id, item.updated_at);
    }
    for (const id of this.versions.keys()) {
      if (seen.has(id)) continue;
      this.index.discard(id);
      this.versions.delete(id);
    }
  }

  /** Ids of the items matching `query`, or null for a blank query (no filtering). */
  search(query: string): Set<string> | null {
    if (!normaliseName(query)) return null;
    return new Set(this.index.search(query).map((r) => r.id as string));
  }

  get size(): number {
    return this.versions.size;
  }
}
