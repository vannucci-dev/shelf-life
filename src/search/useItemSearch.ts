import { useEffect, useMemo, useState } from 'react';
import { DEFAULT_SETTINGS, type IsoDate, type Item } from '../domain';
import { useRepository } from '../inventory/repositoryContext';
import { filterItems, groupDuplicates, sortItems, type ItemFilters, type SortOrder } from './query';
import { ItemSearchIndex } from './searchIndex';

export interface SearchCriteria extends ItemFilters {
  query: string;
  sort: SortOrder;
}

/**
 * Every active item, searched, filtered, sorted and grouped (Req 6.1–6.3).
 *
 * The search index follows the database: each write, wherever it comes from,
 * re-syncs the changed entries, so results stay current without a manual refresh.
 */
export function useItemSearch(criteria: SearchCriteria, today: IsoDate) {
  const repo = useRepository();
  const [index] = useState(() => new ItemSearchIndex());
  const [items, setItems] = useState<Item[] | null>(null);
  const [soonDays, setSoonDays] = useState(DEFAULT_SETTINGS.expiring_soon_days);

  useEffect(() => {
    let active = true;
    void repo.settings.get().then((s) => {
      if (active) setSoonDays(s.expiring_soon_days);
    });
    const stop = repo.items.watchActive((rows) => {
      if (!active) return;
      index.sync(rows);
      setItems(rows);
    });
    return () => {
      active = false;
      stop();
    };
  }, [repo, index]);

  const { query, location, status, sort } = criteria;
  const results = useMemo(() => {
    if (items === null) return null;
    const matches = index.search(query);
    const found = matches ? items.filter((i) => matches.has(i.id)) : items;
    return sortItems(filterItems(found, { location, status }, today, soonDays), sort);
  }, [items, index, query, location, status, sort, today, soonDays]);

  const groups = useMemo(() => (results ? groupDuplicates(results) : null), [results]);

  return { results, groups, total: items?.length ?? null, soonDays };
}
