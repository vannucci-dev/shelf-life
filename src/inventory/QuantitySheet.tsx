import { useId, useState, type FormEvent } from 'react';
import { normaliseQuantity, unitOptions, usedShortcuts, type Item } from '../domain';
import { formatQuantity } from './itemText';

type Mode = 'used' | 'left';

function round(n: number): number {
  return Math.round(n * 1000) / 1000;
}

interface Props {
  item: Item;
  onSave: (quantity: number, unit: string | null) => Promise<void>;
  onCancel: () => void;
}

/**
 * Change an item's amount in one go: "I used" 200 g of 450 g, with quarter
 * and "All" shortcuts, or "I have left" to set the amount and its unit.
 * The − and + on the item sheet stay for small changes.
 */
export function QuantitySheet({ item, onSave, onCancel }: Props) {
  const id = useId();
  const current = normaliseQuantity(item.quantity, item.unit);
  const have = current.quantity ?? 0;
  const [mode, setMode] = useState<Mode>(have > 0 ? 'used' : 'left');
  const [amount, setAmount] = useState(
    mode === 'left' && item.quantity !== undefined ? String(have) : '',
  );
  const [unit, setUnit] = useState(current.unit ?? '');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const typed = amount.trim() === '' ? null : Number(amount.replace(',', '.'));
  const valid = typed !== null && Number.isFinite(typed) && typed >= 0;
  const haveText = formatQuantity(item);
  const shortcuts = mode === 'used' ? usedShortcuts(item.quantity, item.unit) : [];
  const leaves = mode === 'used' && valid ? Math.max(0, round(have - typed)) : null;

  function switchTo(next: Mode) {
    setMode(next);
    setError(null);
    setAmount(next === 'left' && item.quantity !== undefined ? String(have) : '');
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!valid) {
      setError(mode === 'used' ? 'Type how much you used.' : 'Type how much is left.');
      return;
    }
    if (mode === 'used' && typed > have) {
      setError(`You only have ${haveText}. Use "I have left" to set a new amount.`);
      return;
    }
    setError(null);
    setSaving(true);
    try {
      if (mode === 'used') await onSave(Math.max(0, round(have - typed)), current.unit);
      else await onSave(round(typed), unit || null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the amount.');
      setSaving(false);
    }
  }

  return (
    <form className="item-form quantity-form" onSubmit={(e) => void submit(e)} noValidate>
      <p className="muted quantity-have">
        {haveText ? `You have ${haveText}.` : 'No amount set yet.'}
      </p>

      {have > 0 && (
        <div role="group" aria-label="What to change" className="press-group quantity-modes">
          <button type="button" aria-pressed={mode === 'used'} onClick={() => switchTo('used')}>
            I used
          </button>
          <button type="button" aria-pressed={mode === 'left'} onClick={() => switchTo('left')}>
            I have left
          </button>
        </div>
      )}

      <div className="field-row">
        <label className="field">
          <span>{mode === 'used' ? 'Amount used' : 'Amount left'}</span>
          <input
            name="amount"
            type="text"
            inputMode="decimal"
            autoComplete="off"
            autoFocus
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            aria-invalid={error !== null}
            aria-describedby={error ? `${id}-error` : `${id}-hint`}
          />
        </label>
        {mode === 'left' ? (
          <label className="field">
            <span>Unit</span>
            <select name="unit" value={unit} onChange={(e) => setUnit(e.target.value)}>
              {unitOptions(unit).map((u) => (
                <option key={u.id} value={u.id}>
                  {u.label}
                </option>
              ))}
            </select>
          </label>
        ) : (
          current.unit && (
            <span className="field quantity-unit" aria-hidden="true">
              <span>Unit</span>
              <span className="quantity-unit-value">{current.unit}</span>
            </span>
          )
        )}
      </div>

      {shortcuts.length > 0 && (
        <div className="quick-amounts" role="group" aria-label="Quick amounts">
          {shortcuts.map((s) => (
            <button
              key={s.label}
              type="button"
              className="chip"
              aria-pressed={valid && typed === s.amount}
              onClick={() => {
                setAmount(String(s.amount));
                setError(null);
              }}
            >
              {s.label}
            </button>
          ))}
        </div>
      )}

      <p className="field-help" id={`${id}-hint`} aria-live="polite">
        {leaves !== null && typed! <= have
          ? `Leaves ${formatQuantity({ quantity: leaves, unit: current.unit ?? undefined })}.`
          : ' '}
      </p>

      {error && (
        <p className="form-error" id={`${id}-error`} role="alert">
          {error}
        </p>
      )}

      <div className="form-actions">
        <button type="button" className="button secondary" onClick={onCancel}>
          Cancel
        </button>
        <button type="submit" className="button" disabled={saving}>
          Save
        </button>
      </div>
    </form>
  );
}
