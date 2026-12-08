import { useEffect, useState } from 'react';
import { onHouseholdChange } from './events';

/**
 * Tells someone the owner removed them from a household (task 22, Req 11.12).
 * Their device has already cleared that household's items and moved to a new
 * empty household of their own, so this says what happened and why the
 * inventory is empty.
 */
export function RemovedNotice() {
  const [removedFrom, setRemovedFrom] = useState<string | null>(null);

  useEffect(
    () =>
      onHouseholdChange((change) => {
        if (change.removedFrom) setRemovedFrom(change.removedFrom);
      }),
    [],
  );

  if (!removedFrom) return null;
  return (
    <div className="notice-banner" role="alert">
      <p>
        You were removed from <strong>{removedFrom}</strong>. Its items have been cleared from this
        device, and you now have an inventory of your own.
      </p>
      <button type="button" className="button secondary" onClick={() => setRemovedFrom(null)}>
        OK
      </button>
    </div>
  );
}
