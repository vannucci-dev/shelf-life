import { BottomSheet } from '../ui';

interface Props {
  /** Scanned items in the batch, counting repeats. */
  count: number;
  onDiscard: () => void;
  onKeep: () => void;
  keepLabel?: string;
}

/**
 * "Discard N scanned items?" (DiscardConfirm board, Req 13.7): asked before
 * closing with a batch that hasn't been added.
 */
export function DiscardSheet({ count, onDiscard, onKeep, keepLabel = 'Keep checking' }: Props) {
  return (
    <BottomSheet
      role="alertdialog"
      title={`Discard ${count} scanned ${count === 1 ? 'item' : 'items'}?`}
      onClose={onKeep}
    >
      <p className="sheet-text">
        {count === 1 ? 'It hasn’t' : 'They haven’t'} been added yet. If you leave now you’ll need to
        scan {count === 1 ? 'it' : 'them'} again.
      </p>
      <div className="stack-actions">
        <button type="button" className="button danger block" onClick={onDiscard}>
          Discard and close
        </button>
        <button type="button" className="button secondary block" onClick={onKeep}>
          {keepLabel}
        </button>
      </div>
    </BottomSheet>
  );
}
