import { useEffect, useState } from 'react';
import { CheckIcon } from '../ui';
import type { CompactItem } from './compactInventory';
import { RecipeCardSkeletons } from './RecipeCard';
import { searchingFor } from './recipeText';

/** When the middle step hands over to the last one. A search takes 1 to 2 minutes. */
const CHECKING_AFTER_MS = 50_000;

/**
 * The loader while Claude searches recipe sites (RecipesLoading board). The
 * search lives outside the screen, so leaving is fine. The steps follow the
 * time taken, since the server doesn't report progress.
 */
export function RecipesLoading({
  items,
  startedAt,
}: {
  items: readonly CompactItem[];
  startedAt: number;
}) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 2000);
    return () => clearInterval(timer);
  }, []);
  const checking = now - startedAt >= CHECKING_AFTER_MS;
  const steps = [
    { text: 'Picked what to use up first', state: 'done' },
    { text: 'Searching trusted recipe sites', state: checking ? 'done' : 'active' },
    { text: 'Checking ingredients and links', state: checking ? 'active' : 'todo' },
  ] as const;

  return (
    <>
      <section className="recipes-loading" role="status" aria-live="polite">
        <div>
          <h2>Finding recipes for {searchingFor(items)}</h2>
          <p>This usually takes 1 to 2 minutes. You can leave this screen, we keep looking.</p>
        </div>
        <ol>
          {steps.map((step) => (
            <li key={step.text} className={`step step-${step.state}`}>
              <span className="step-mark" aria-hidden="true">
                {step.state === 'done' && <CheckIcon size={14} />}
              </span>
              {step.text}
              {step.state === 'active' && <span className="visually-hidden"> (in progress)</span>}
            </li>
          ))}
        </ol>
      </section>
      <RecipeCardSkeletons count={2} />
    </>
  );
}
