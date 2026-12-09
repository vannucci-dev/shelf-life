import { thisNoun } from '../add/addText';
import { formatShortDate, type Item } from '../domain';
import { formatQuantity } from '../inventory/itemText';
import { LOCATION_LABELS } from '../inventory/locations';
import { BottomSheet, ScanFrameIcon } from '../ui';
import type { Entry } from './ReviewScreen';
import { incrementedQuantity } from './reviewDraft';

interface Props {
  entry: Entry;
  today: string;
  onChoose: (choice: 'increment' | 'new' | 'remove') => void;
  onClose: () => void;
}

/** "use by 12 Dec", "best before 3 Mar", "good until ~ 9 Dec". */
function dateWords(kind: Item['expiry_kind'], date: string | undefined, today: string) {
  if (!date || kind === 'none') return null;
  const when = formatShortDate(date, { reference: today });
  return kind === 'use_by'
    ? `use by ${when}`
    : kind === 'estimated'
      ? `good until ~${when}`
      : `best before ${when}`;
}

/**
 * A scanned code that matches an item already at home (DuplicateCheck board,
 * Req 9.4): add to the one I have, keep it separate, or remove the scan.
 */
export function DuplicateSheet({ entry, today, onChoose, onClose }: Props) {
  const match = entry.matches[0]!;
  const draft = entry.draft!;
  const quantity = formatQuantity(match);
  const theirs = dateWords(match.expiry_kind, match.expiry_date, today);
  const ours = draft.expiry_date ? dateWords(draft.expiry_kind, draft.expiry_date, today) : null;
  const where = `In the ${LOCATION_LABELS[match.location]}${theirs ? `, ${theirs}` : ''}.`;
  const lookupText =
    entry.lookup?.status === 'found' ? entry.lookup.details.quantity_text : undefined;
  const becomes = incrementedQuantity(match, lookupText, entry.count);
  const becomesText = `Becomes ${becomes}${match.unit ? ` ${match.unit}` : ''}${theirs ? `, ${theirs}` : ''}`;

  return (
    <BottomSheet title={`You already have ${thisNoun(match.name)}`} onClose={onClose} hideTitle>
      <div className="dup-head">
        <span className="dup-icon" aria-hidden="true">
          <ScanFrameIcon />
        </span>
        <p className="dup-title" aria-hidden="true">
          You already have {thisNoun(match.name)}
        </p>
      </div>
      <div className="dup-card">
        <span className="dup-card-title">
          {match.name}
          {quantity ? `, ${quantity}` : ''}
        </span>
        <span className="dup-card-text">
          {where}
          {ours ? ` The new one says ${ours}.` : ''}
        </span>
      </div>
      <div className="stack-actions">
        <button
          type="button"
          className="choice-button primary"
          onClick={() => onChoose('increment')}
        >
          <span className="choice-title">Add to the one I have</span>
          <span className="choice-sub">{becomesText}</span>
        </button>
        <button type="button" className="choice-button" onClick={() => onChoose('new')}>
          <span className="choice-title">Keep it separate</span>
          <span className="choice-sub">Its own item with its own date</span>
        </button>
        <button
          type="button"
          className="button danger-outline block"
          onClick={() => onChoose('remove')}
        >
          Remove this scan
        </button>
      </div>
    </BottomSheet>
  );
}
