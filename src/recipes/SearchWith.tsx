import { useState } from 'react';
import { LOCATION_LABELS } from '../inventory/locations';
import { Button, CheckIcon } from '../ui';
import type { CompactItem } from './compactInventory';
import { daysText, quantityText } from './recipeText';

/** Rows shown before "+ N more", unless more items are expiring than that. */
const SHOWN = 4;

interface Props {
  /** Already in search order. */
  items: readonly CompactItem[];
  excluded: ReadonlySet<string>;
  /** True after an earlier search, so the words can say the food changed. */
  changed: boolean;
  onToggle: (id: string, out: boolean) => void;
  onSearch: () => void;
}

/**
 * "Search with these" (RecipesStale board): what a search would use, expiring
 * first, each with a tick to leave it out, and the Search button. Nothing is
 * searched until it's pressed, since each search costs money.
 */
export function SearchWith({ items, excluded, changed, onToggle, onSearch }: Props) {
  const [expanded, setExpanded] = useState(false);
  const expiringCount = items.filter((i) => i.expiring).length;
  const shown = expanded ? items.length : Math.max(SHOWN, expiringCount);
  const visible = items.slice(0, shown);
  const more = items.length - visible.length;
  const anyIncluded = items.some((i) => !excluded.has(i.id));

  return (
    <div className="search-with">
      <div className="search-with-head">
        <h2 id="search-with-title">Search with these</h2>
        <p>
          {changed
            ? 'Your food changed since the last search. Untick anything to leave it out.'
            : 'We’ll look for recipes that use these, soonest first. Untick anything to leave it out.'}
        </p>
      </div>
      <div className="search-with-list" role="group" aria-labelledby="search-with-title">
        {visible.map((item) => {
          const on = !excluded.has(item.id);
          const days = daysText(item);
          const meta = [quantityText(item), LOCATION_LABELS[item.location]]
            .filter(Boolean)
            .join(' · ');
          return (
            <button
              key={item.id}
              type="button"
              role="checkbox"
              aria-checked={on}
              className="search-with-row"
              onClick={() => onToggle(item.id, on)}
            >
              <span className="tick" aria-hidden="true">
                {on && <CheckIcon size={16} />}
              </span>
              <span className="row-text">
                <span className="row-title">{item.name}</span>
                <span className="row-meta">{meta}</span>
              </span>
              {days && <span className="expiry-pill pill-soon">{days}</span>}
            </button>
          );
        })}
        {more > 0 && (
          <button type="button" className="search-with-more" onClick={() => setExpanded(true)}>
            + {more} more from your cupboards and spices
          </button>
        )}
      </div>
      <Button block disabled={!anyIncluded} onClick={onSearch}>
        Search recipes
      </Button>
    </div>
  );
}
