import { useEffect, useState } from 'react';
import { BottomSheet, Button } from '../ui';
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
  const close = () => setRemovedFrom(null);
  return (
    <BottomSheet title={`You were removed from ${removedFrom}`} role="alertdialog" onClose={close}>
      <p className="sheet-text">
        The owner took you out of the household. Its food has been cleared from this phone, and you
        now have a kitchen of your own.
      </p>
      <Button block onClick={close}>
        OK
      </Button>
    </BottomSheet>
  );
}
