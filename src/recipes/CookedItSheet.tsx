import { useState } from 'react';
import type { Item } from '../domain';
import { BottomSheet, Button, MinusIcon, SmallPlusIcon } from '../ui';
import { cookedChanges, cookedPlan, type CookedChange } from './cookedIt';
import { round, stepFor } from './recipeText';
import type { SuggestedRecipe } from './remote';

interface Props {
  recipe: SuggestedRecipe;
  items: readonly Item[];
  onApply: (changes: CookedChange[]) => Promise<void>;
  onClose: () => void;
}

type Used = 'all' | 'some' | 'none';

interface Choice {
  used: Used;
  /** "Left after cooking" as typed, so a half-typed number isn't fought over. */
  left: string;
}

function formatQuantity(item: Item): string {
  return [item.quantity, item.unit].filter((v) => v !== undefined && v !== '').join(' ');
}

function initialChoice(item: Item, suggestedLeft: number | null): Choice {
  if (suggestedLeft === null) return { used: 'none', left: String(item.quantity ?? '') };
  if (suggestedLeft <= 0) return { used: 'all', left: '0' };
  return { used: 'some', left: String(suggestedLeft) };
}

/**
 * "Cooked it? Nice." (CookedIt board, Req 10.6): for each inventory item the
 * recipe used, Used all, Some (with how much is left) or None. Our guess from
 * the recipe's amounts is picked to start with; nothing changes until Update.
 */
export function CookedItSheet({ recipe, items, onApply, onClose }: Props) {
  const [plan] = useState(() => cookedPlan(recipe, items));
  const [choices, setChoices] = useState<Choice[]>(() =>
    plan.rows.map((row) => initialChoice(row.item, row.suggestedLeft)),
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function update(index: number, patch: Partial<Choice>) {
    setChoices((current) => current.map((c, i) => (i === index ? { ...c, ...patch } : c)));
  }

  function pick(index: number, used: Used) {
    const item = plan.rows[index]!.item;
    const choice = choices[index]!;
    if (used !== 'some') {
      update(index, { used });
      return;
    }
    // "Some" from elsewhere starts at half, unless a sensible amount is already there.
    const current = Number(choice.left);
    const quantity = item.quantity ?? 0;
    const fine = choice.used === 'some' || (current > 0 && current < quantity);
    update(index, {
      used,
      left: fine ? choice.left : String(round(Math.max(stepFor(item), quantity / 2))),
    });
  }

  function nudge(index: number, direction: 1 | -1) {
    const item = plan.rows[index]!.item;
    const step = stepFor(item);
    const current = Number(choices[index]!.left) || 0;
    const next = Math.min(
      item.quantity ?? Infinity,
      Math.max(0, round(current + direction * step)),
    );
    update(index, { left: String(next), used: next <= 0 ? 'all' : 'some' });
  }

  const changes = cookedChanges(
    plan.rows.map((row, i) => {
      const choice = choices[i]!;
      const text = choice.left.trim();
      const typed = text === '' ? null : Number(text);
      const left =
        choice.used === 'all' ? 0 : typed !== null && Number.isFinite(typed) ? typed : null;
      return { item: row.item, include: choice.used !== 'none', left };
    }),
  );

  async function apply() {
    setSaving(true);
    setError(null);
    try {
      await onApply(changes);
    } catch (e) {
      console.error('cooked it failed', e);
      setError('Couldn’t update your food. Try again.');
      setSaving(false);
    }
  }

  const count = changes.length;

  return (
    <BottomSheet title="Cooked it? Nice." onClose={onClose} className="cooked-sheet">
      {plan.rows.length === 0 ? (
        <p className="sheet-text">
          None of the food this recipe uses is still in your kitchen, so there’s nothing to update.
        </p>
      ) : (
        <>
          <p className="sheet-text">What did you use? We’ll update your food.</p>
          <ul className="cooked-list" aria-label="Food used">
            {plan.rows.map((row, index) => {
              const choice = choices[index]!;
              const name = row.item.name;
              const hasQuantity = row.item.quantity !== undefined;
              const options: { id: Used; label: string }[] = hasQuantity
                ? [
                    { id: 'all', label: 'Used all' },
                    { id: 'some', label: 'Some' },
                    { id: 'none', label: 'None' },
                  ]
                : [
                    { id: 'all', label: 'Used all' },
                    { id: 'none', label: 'None' },
                  ];
              return (
                <li key={row.item.id} className="cooked-row">
                  <div className="cooked-top">
                    <span className="cooked-name">{name}</span>
                    {hasQuantity && (
                      <span className="cooked-have">You have {formatQuantity(row.item)}</span>
                    )}
                  </div>
                  <div
                    role="group"
                    aria-label={`How much ${name}`}
                    className="cooked-options"
                    style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}
                  >
                    {options.map((o) => (
                      <button
                        key={o.id}
                        type="button"
                        aria-pressed={choice.used === o.id}
                        onClick={() => pick(index, o.id)}
                      >
                        {o.label}
                      </button>
                    ))}
                  </div>
                  {choice.used === 'some' && (
                    <div className="cooked-left">
                      <span>Left after cooking</span>
                      <div className="cooked-stepper">
                        <button
                          type="button"
                          aria-label={`Less ${name} left`}
                          onClick={() => nudge(index, -1)}
                        >
                          <MinusIcon />
                        </button>
                        <label className="cooked-value">
                          <input
                            type="number"
                            inputMode="decimal"
                            min="0"
                            step="any"
                            aria-label={`${name} left`}
                            value={choice.left}
                            onChange={(e) => update(index, { left: e.target.value })}
                          />
                          {row.item.unit && <span>{row.item.unit}</span>}
                        </label>
                        <button
                          type="button"
                          aria-label={`More ${name} left`}
                          onClick={() => nudge(index, 1)}
                        >
                          <SmallPlusIcon />
                        </button>
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
      {plan.gone.length > 0 && (
        <p className="sheet-text">Already gone from your kitchen: {plan.gone.join(', ')}.</p>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <div className="cooked-actions">
        <Button variant="secondary" className="cooked-skip" onClick={onClose}>
          Skip
        </Button>
        <Button
          className="cooked-update"
          disabled={saving || count === 0}
          onClick={() => void apply()}
        >
          {count === 0 ? 'Nothing to update' : `Update ${count} ${count === 1 ? 'item' : 'items'}`}
        </Button>
      </div>
    </BottomSheet>
  );
}
