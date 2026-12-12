import { useId, type ReactNode } from 'react';
import { LOCATIONS, type Location } from '../domain';
import { LOCATION_SHORT_LABELS } from '../inventory/locations';
import {
  ChevronDownIcon,
  FreezerIcon,
  FridgeIcon,
  MinusIcon,
  PantryIcon,
  SmallPlusIcon,
  SpicesIcon,
} from '../ui';

/**
 * Form pieces shared by Add it yourself, Check your items and the photo review
 * (task 28 boards): the 4-cell "Where" picker, the date-type switch, the
 * quantity stepper and the small location chip on a scanned row.
 */

const LOCATION_ICONS: Record<Location, ReactNode> = {
  fridge: <FridgeIcon />,
  freezer: <FreezerIcon />,
  pantry: <PantryIcon />,
  spice_rack: <SpicesIcon />,
};

/** A labelled group of toggle buttons with one pressed, like the boards' "Where" and "Date". */
function PressGroup<T extends string>({
  label,
  hiddenLabel,
  options,
  value,
  onChange,
  className,
}: {
  label: string;
  /** Names the group for screen readers when the visible label says something else. */
  hiddenLabel?: string;
  options: readonly { id: T; label: string; icon?: ReactNode }[];
  /** `null` leaves every button unpressed, e.g. an estimated date on the scan sheet. */
  value: T | null;
  onChange: (id: T) => void;
  className: string;
}) {
  const labelId = useId();
  return (
    <div className="form-field">
      <span className="form-label" id={labelId}>
        {label}
      </span>
      <div
        role="group"
        aria-labelledby={hiddenLabel ? undefined : labelId}
        aria-label={hiddenLabel}
        className={className}
        style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}
      >
        {options.map((o) => (
          <button
            key={o.id}
            type="button"
            aria-pressed={o.id === value}
            onClick={() => onChange(o.id)}
          >
            {o.icon}
            <span>{o.label}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

const LOCATION_OPTIONS = LOCATIONS.map((l) => ({
  id: l,
  label: LOCATION_SHORT_LABELS[l],
  icon: LOCATION_ICONS[l],
}));

export function LocationPicker({
  value,
  onChange,
}: {
  value: Location;
  onChange: (location: Location) => void;
}) {
  return (
    <PressGroup
      label="Where"
      hiddenLabel="Location"
      options={LOCATION_OPTIONS}
      value={value}
      onChange={onChange}
      className="press-group press-icons"
    />
  );
}

/** What the date on a form means; "none" is "No date" (an estimate may stand in). */
export type DateChoice = 'use_by' | 'best_before' | 'none';

const DATE_OPTIONS: readonly { id: DateChoice; label: string }[] = [
  { id: 'use_by', label: 'Use by' },
  { id: 'best_before', label: 'Best before' },
  { id: 'none', label: 'No date' },
];

export function DateChoicePicker({
  value,
  onChange,
  withNone = true,
}: {
  /** `null` when the date is an estimate: none of the three applies yet. */
  value: DateChoice | null;
  onChange: (choice: DateChoice) => void;
  /** Without "No date". */
  withNone?: boolean;
}) {
  return (
    <PressGroup
      label="Date"
      hiddenLabel="Date type"
      options={withNone ? DATE_OPTIONS : DATE_OPTIONS.slice(0, 2)}
      value={value}
      onChange={onChange}
      className="press-group"
    />
  );
}

/** The stepper from the ManualAdd board; the number can also be typed, e.g. 400 for grams. */
export function QuantityStepper({
  value,
  onChange,
}: {
  /** Form text, so a half-typed number survives. */
  value: string;
  onChange: (value: string) => void;
}) {
  const labelId = useId();
  const n = Number(value);
  const current = value.trim() !== '' && Number.isFinite(n) ? n : 0;
  return (
    <div className="form-field">
      <span className="form-label" id={labelId}>
        Quantity
      </span>
      <div className="qty-stepper" role="group" aria-labelledby={labelId}>
        <button
          type="button"
          aria-label="Less quantity"
          disabled={current <= 1}
          onClick={() => onChange(String(Math.max(1, Math.ceil(current) - 1)))}
        >
          <MinusIcon />
        </button>
        <input
          aria-labelledby={labelId}
          inputMode="decimal"
          autoComplete="off"
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
        <button
          type="button"
          aria-label="More quantity"
          onClick={() => onChange(String(Math.floor(current) + 1))}
        >
          <SmallPlusIcon />
        </button>
      </div>
    </div>
  );
}

/** A native select drawn as the boards' rounded button with a chevron. */
export function SelectButton<T extends string>({
  value,
  options,
  onChange,
  label,
  id,
  className = 'select-button',
}: {
  value: T;
  options: readonly { id: T; label: string }[];
  onChange: (value: T) => void;
  /** Accessible name, e.g. "Location for Semi-skimmed milk". */
  label?: string;
  /** For a visible `<label htmlFor>`. */
  id?: string;
  className?: string;
}) {
  const current = options.find((o) => o.id === value)?.label ?? '';
  return (
    <span className={className}>
      <span aria-hidden="true">{current}</span>
      <ChevronDownIcon />
      <select
        id={id}
        aria-label={label}
        value={value}
        onChange={(e) => onChange(e.target.value as T)}
      >
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.label}
          </option>
        ))}
      </select>
    </span>
  );
}
