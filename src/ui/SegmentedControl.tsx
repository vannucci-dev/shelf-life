import { useRef, type KeyboardEvent, type ReactNode } from 'react';

export interface Segment {
  id: string;
  label: string;
  /** Drawn above the label, as in the Inventory location control. */
  icon?: ReactNode;
  /** Greyed out and skipped, e.g. Saved with nothing saved. */
  disabled?: boolean;
}

interface Props {
  segments: readonly Segment[];
  selected: string;
  onSelect: (id: string) => void;
  /** Accessible name of the tab list, e.g. "Locations". */
  label: string;
  /** Prefix for tab and panel ids: tabs are `<idPrefix>tab-<id>`, panels `<idPrefix>panel-<id>`. */
  idPrefix?: string;
}

/**
 * Equal-width cells in one rounded track (design §11.2), used for locations
 * and Ideas / Saved. Follows the WAI-ARIA tabs pattern (arrow keys, Home, End),
 * so it never scrolls sideways or wraps.
 */
export function SegmentedControl({ segments, selected, onSelect, label, idPrefix = '' }: Props) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);

  function onKeyDown(e: KeyboardEvent, index: number) {
    const last = segments.length - 1;
    const next =
      e.key === 'ArrowRight'
        ? index === last
          ? 0
          : index + 1
        : e.key === 'ArrowLeft'
          ? index === 0
            ? last
            : index - 1
          : e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? last
              : null;
    if (next === null || segments[next]!.disabled) return;
    e.preventDefault();
    onSelect(segments[next]!.id);
    refs.current[next]?.focus();
  }

  return (
    <div
      className={segments.some((s) => s.icon) ? 'segmented segmented-icons' : 'segmented'}
      role="tablist"
      aria-label={label}
      style={{ gridTemplateColumns: `repeat(${segments.length}, minmax(0, 1fr))` }}
    >
      {segments.map((s, i) => {
        const isSelected = s.id === selected;
        return (
          <button
            key={s.id}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="tab"
            id={`${idPrefix}tab-${s.id}`}
            className="segment"
            aria-selected={isSelected}
            aria-controls={`${idPrefix}panel-${s.id}`}
            tabIndex={isSelected ? 0 : -1}
            disabled={s.disabled}
            onClick={() => onSelect(s.id)}
            onKeyDown={(e) => onKeyDown(e, i)}
          >
            {s.icon}
            <span className="segment-label">{s.label}</span>
          </button>
        );
      })}
    </div>
  );
}
