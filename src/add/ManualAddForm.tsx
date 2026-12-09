import { useId, useState, type FormEvent, type ReactNode } from 'react';
import type { NewItem } from '../db';
import {
  SHELF_LIFE_RULES,
  daysBetween,
  estimateExpiry,
  guessCategory,
  toLocalIsoDate,
  type Location,
  type ShelfLifeRule,
} from '../domain';
import { LOCATION_LABELS } from '../inventory/locations';
import { categoryLabel, fullDate } from './addText';
import {
  DateChoicePicker,
  LocationPicker,
  QuantityStepper,
  SelectButton,
  type DateChoice,
} from './fields';

const UNITS = [
  '',
  'g',
  'kg',
  'ml',
  'L',
  'pack',
  'tin',
  'jar',
  'bottle',
  'bag',
  'portions',
  'pieces',
];
const UNIT_OPTIONS = UNITS.map((u) => ({ id: u, label: u || 'No unit' }));

interface Props {
  defaultLocation: Location;
  /** Saves the item; the form shows a thrown error under the button. */
  onSubmit: (item: NewItem) => Promise<void>;
  /** Shown above the fields, e.g. the photo that couldn't be read (Req 2.5). */
  lead?: ReactNode;
  source?: NewItem['source'];
  rules?: readonly ShelfLifeRule[];
}

/**
 * "Add it yourself" (ManualAdd board, Req 1.1, 4.1): name, a quantity stepper
 * and unit, where it goes, and its date. "No date" estimates one from the kind
 * of food the name suggests, and says so before it is added.
 */
export function ManualAddForm({
  defaultLocation,
  onSubmit,
  lead,
  source = 'manual',
  rules = SHELF_LIFE_RULES,
}: Props) {
  const id = useId();
  const today = toLocalIsoDate();
  const [name, setName] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [unit, setUnit] = useState('');
  const [location, setLocation] = useState<Location>(defaultLocation);
  const [choice, setChoice] = useState<DateChoice>('none');
  const [date, setDate] = useState('');
  const [error, setError] = useState<{ field: 'name' | 'quantity' | 'date'; text: string } | null>(
    null,
  );
  const [saving, setSaving] = useState(false);

  const category = guessCategory(name);
  const estimate = choice === 'none' ? estimateExpiry(rules, category, location, today) : undefined;

  async function submit(e: FormEvent) {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setError({ field: 'name', text: 'Give it a name.' });
      return;
    }
    const q = quantity.trim();
    const qty = q === '' ? undefined : Number(q);
    if (qty !== undefined && (!Number.isFinite(qty) || qty < 0)) {
      setError({ field: 'quantity', text: 'Quantity must be zero or more.' });
      return;
    }
    if (choice !== 'none' && !date) {
      setError({ field: 'date', text: 'Add the date from the pack, or choose No date.' });
      return;
    }
    setError(null);
    const item: NewItem = { name: trimmed, location, source, expiry_kind: 'none' };
    if (qty !== undefined) item.quantity = qty;
    if (unit) item.unit = unit;
    if (category) item.category = category;
    if (choice !== 'none') {
      item.expiry_date = date;
      item.expiry_kind = choice;
    } else if (estimate) {
      item.expiry_date = estimate;
      item.expiry_kind = 'estimated';
    }
    setSaving(true);
    try {
      await onSubmit(item);
    } catch (err) {
      setError({
        field: 'name',
        text: err instanceof Error ? err.message : 'Could not add the item.',
      });
      setSaving(false);
    }
  }

  const errorId = `${id}-error`;
  const invalid = (field: 'name' | 'quantity' | 'date') =>
    error?.field === field ? { 'aria-invalid': true, 'aria-describedby': errorId } : {};

  return (
    <form className="add-form" onSubmit={(e) => void submit(e)} noValidate>
      {lead}
      <div className="form-field">
        <label className="form-label" htmlFor={`${id}-name`}>
          Name
        </label>
        <input
          id={`${id}-name`}
          className="text-input"
          value={name}
          onChange={(e) => setName(e.target.value)}
          autoComplete="off"
          {...invalid('name')}
        />
      </div>

      <div className="add-form-qty">
        <QuantityStepper value={quantity} onChange={setQuantity} />
        <div className="form-field add-form-unit">
          <label className="form-label" htmlFor={`${id}-unit`}>
            Unit
          </label>
          <SelectButton id={`${id}-unit`} value={unit} options={UNIT_OPTIONS} onChange={setUnit} />
        </div>
      </div>

      <LocationPicker value={location} onChange={setLocation} />

      <div className="form-field">
        <DateChoicePicker value={choice} onChange={setChoice} />
        {choice !== 'none' ? (
          <input
            type="date"
            className="text-input"
            aria-label={choice === 'use_by' ? 'Use by date' : 'Best before date'}
            value={date}
            min={today}
            onChange={(e) => setDate(e.target.value)}
            {...invalid('date')}
          />
        ) : estimate ? (
          <div className="estimate-note" role="note">
            <span className="estimate-title">
              We’ll estimate about {daysBetween(today, estimate)}{' '}
              {daysBetween(today, estimate) === 1 ? 'day' : 'days'}
            </span>
            <span className="estimate-sub">
              {categoryLabel(category!)} in the {LOCATION_LABELS[location].toLowerCase()}. Shown as
              “Good until {fullDate(estimate, true).replace(/ \d{4}$/, '')}”.
            </span>
          </div>
        ) : (
          <div className="estimate-note estimate-none" role="note">
            <span className="estimate-sub">
              {location === 'spice_rack' || location === 'pantry'
                ? 'Fine for things that keep, like spices and tins.'
                : 'Without a date there are no reminders. Pick a date type to add one.'}
            </span>
          </div>
        )}
      </div>

      {error && (
        <p id={errorId} className="form-error" role="alert">
          {error.text}
        </p>
      )}

      <div className="action-bar">
        <button type="submit" className="button block" disabled={saving}>
          {saving ? 'Adding…' : `Add to ${LOCATION_LABELS[location]}`}
        </button>
      </div>
    </form>
  );
}
