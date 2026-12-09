import { useState } from 'react';
import type { Item } from '../domain';
import { BottomSheet } from '../ui';
import { cookedChanges, cookedPlan, type CookedChange } from './cookedIt';
import type { SuggestedRecipe } from './remote';

interface Props {
  recipe: SuggestedRecipe;
  items: readonly Item[];
  onApply: (changes: CookedChange[]) => Promise<void>;
  onClose: () => void;
}

interface Choice {
  include: boolean;
  /** The "left" box as typed, so a half-typed number isn't fought over. */
  left: string;
}

function formatQuantity(item: Item): string {
  return [item.quantity, item.unit].filter((v) => v !== undefined && v !== '').join(' ');
}

/**
 * The checklist after cooking (Req 10.6): each inventory item the recipe used,
 * with the quantity we think is left. Nothing changes until "Update inventory".
 */
export function CookedItSheet({ recipe, items, onApply, onClose }: Props) {
  const [plan] = useState(() => cookedPlan(recipe, items));
  const [choices, setChoices] = useState<Choice[]>(() =>
    plan.rows.map((row) => ({
      include: row.include,
      left: String(row.suggestedLeft ?? row.item.quantity ?? ''),
    })),
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function update(index: number, patch: Partial<Choice>) {
    setChoices((current) => current.map((c, i) => (i === index ? { ...c, ...patch } : c)));
  }

  const changes = cookedChanges(
    plan.rows.map((row, i) => {
      const text = choices[i]!.left.trim();
      const left = text === '' ? null : Number(text);
      return {
        item: row.item,
        include: choices[i]!.include,
        left: left !== null && Number.isFinite(left) ? left : null,
      };
    }),
  );

  async function apply() {
    setSaving(true);
    setError(null);
    try {
      await onApply(changes);
    } catch (e) {
      console.error('cooked it failed', e);
      setError('Couldn’t update the inventory. Try again.');
      setSaving(false);
    }
  }

  return (
    <BottomSheet title={`Cooked ${recipe.title}?`} onClose={onClose}>
      {plan.rows.length === 0 ? (
        <p className="muted">
          None of the items this recipe used are still in your inventory, so there’s nothing to
          update.
        </p>
      ) : (
        <>
          <p className="muted">
            Tick what you used and check how much is left. Set it to 0 if it’s all gone.
          </p>
          <ul className="cooked-list" aria-label="Ingredients used">
            {plan.rows.map((row, index) => {
              const choice = choices[index]!;
              const name = row.item.name;
              const hasQuantity = row.item.quantity !== undefined;
              return (
                <li key={row.item.id} className="cooked-row">
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={choice.include}
                      onChange={(e) => update(index, { include: e.target.checked })}
                    />
                    <span>
                      <strong>{name}</strong>
                      <span className="muted">
                        {' '}
                        · recipe: {row.uses}
                        {hasQuantity && <> · you have {formatQuantity(row.item)}</>}
                      </span>
                    </span>
                  </label>
                  {hasQuantity ? (
                    <div className="cooked-left">
                      <label>
                        <span>Left</span>
                        <input
                          type="number"
                          inputMode="decimal"
                          min="0"
                          step="any"
                          aria-label={`${name} left`}
                          value={choice.left}
                          onChange={(e) => update(index, { left: e.target.value, include: true })}
                        />
                        {row.item.unit && <span className="muted">{row.item.unit}</span>}
                      </label>
                      <button
                        type="button"
                        className="chip"
                        aria-label={`Used all the ${name}`}
                        onClick={() => update(index, { left: '0', include: true })}
                      >
                        All used
                      </button>
                    </div>
                  ) : (
                    choice.include && (
                      <p className="muted cooked-note">Will be marked as used up.</p>
                    )
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
      {plan.gone.length > 0 && (
        <p className="muted">Already gone from your inventory: {plan.gone.join(', ')}.</p>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <div className="form-actions">
        <button
          type="button"
          className="button"
          disabled={saving || changes.length === 0}
          onClick={() => void apply()}
        >
          Update inventory
        </button>
        <button type="button" className="button secondary" onClick={onClose}>
          Cancel
        </button>
      </div>
    </BottomSheet>
  );
}
