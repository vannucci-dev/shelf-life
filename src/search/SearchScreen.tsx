import { useState } from 'react';
import { LOCATIONS, toLocalIsoDate, type Location } from '../domain';
import { ItemListView } from '../inventory/ItemListView';
import { LOCATION_LABELS } from '../inventory/locations';
import { SORT_LABELS, STATUS_LABELS, type SortOrder, type StatusFilter } from './query';
import { useItemSearch, type SearchCriteria } from './useItemSearch';

const INITIAL: SearchCriteria = { query: '', location: 'all', status: 'all', sort: 'expiry' };
const noop = () => {};

/**
 * Search across every location, with location and status filters and a sort
 * order (Req 6.1, 6.2). Entries with the same name are grouped (Req 6.3).
 */
export function SearchScreen() {
  const [criteria, setCriteria] = useState(INITIAL);
  const { results, groups, total, soonDays } = useItemSearch(criteria, toLocalIsoDate());
  const set = (patch: Partial<SearchCriteria>) => setCriteria((c) => ({ ...c, ...patch }));
  const filtered =
    criteria.query.trim() !== '' || criteria.location !== 'all' || criteria.status !== 'all';

  return (
    <>
      <form className="search-controls" role="search" onSubmit={(e) => e.preventDefault()}>
        <label className="field">
          Search items
          <input
            type="search"
            value={criteria.query}
            placeholder="e.g. tomatoes"
            autoComplete="off"
            enterKeyHint="search"
            onChange={(e) => set({ query: e.target.value })}
          />
        </label>
        <div className="field-row">
          <label className="field">
            Location
            <select
              value={criteria.location}
              onChange={(e) => set({ location: e.target.value as Location | 'all' })}
            >
              <option value="all">All locations</option>
              {LOCATIONS.map((l) => (
                <option key={l} value={l}>
                  {LOCATION_LABELS[l]}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            Status
            <select
              value={criteria.status}
              onChange={(e) => set({ status: e.target.value as StatusFilter | 'all' })}
            >
              <option value="all">Any status</option>
              {(Object.keys(STATUS_LABELS) as StatusFilter[]).map((s) => (
                <option key={s} value={s}>
                  {STATUS_LABELS[s]}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            Sort by
            <select
              value={criteria.sort}
              onChange={(e) => set({ sort: e.target.value as SortOrder })}
            >
              {(Object.keys(SORT_LABELS) as SortOrder[]).map((s) => (
                <option key={s} value={s}>
                  {SORT_LABELS[s]}
                </option>
              ))}
            </select>
          </label>
        </div>
      </form>

      {results && total !== 0 && (
        <p className="result-count muted" role="status">
          {results.length === total
            ? `${total} ${total === 1 ? 'item' : 'items'}`
            : `${results.length} of ${total} items`}
        </p>
      )}

      <ItemListView
        items={results}
        groups={groups}
        soonDays={soonDays}
        refresh={noop}
        listLabel="Search results"
        showLocation
        empty={
          total === 0 ? (
            <>
              <p>Nothing in your inventory yet.</p>
              <p className="muted">Items you add in any location show up here.</p>
            </>
          ) : (
            <>
              <p>
                {criteria.query.trim()
                  ? `No items match "${criteria.query.trim()}".`
                  : 'No items match these filters.'}
              </p>
              {filtered && (
                <button
                  type="button"
                  className="button secondary"
                  onClick={() => setCriteria(INITIAL)}
                >
                  Clear search and filters
                </button>
              )}
            </>
          )
        }
      />
    </>
  );
}
