import { useState } from 'react';
import { DateChoicePicker } from '../add/fields';
import { fullDate } from '../add/addText';
import { toLocalIsoDate, type ShelfLifeRule } from '../domain';
import { PhotoButtons } from '../photo/PhotoButtons';
import { applyReadDate } from '../photo/photoDraft';
import { READ_FAILURE_MESSAGES, readDate } from '../photo/readPhoto';
import type { ExtractRemote } from '../photo/remote';
import { BottomSheet } from '../ui';
import { estimateFor, type Draft } from './reviewDraft';

interface Props {
  /** The item's name, for the sheet's title. */
  name: string;
  draft: Draft;
  rules: readonly ShelfLifeRule[];
  extract: ExtractRemote | null;
  onSave: (patch: Pick<Draft, 'expiry_date' | 'expiry_kind'>) => void;
  onClose: () => void;
}

/**
 * The date of one scanned item (Req 9.2): the date on the pack as use by or
 * best before, a photo of the date, or an estimate from the kind of food.
 */
export function DateSheet({ name, draft, rules, extract, onSave, onClose }: Props) {
  const today = toLocalIsoDate();
  const [choice, setChoice] = useState<'use_by' | 'best_before'>(
    draft.expiry_kind === 'use_by' ? 'use_by' : 'best_before',
  );
  const [date, setDate] = useState(draft.expiry_kind === 'estimated' ? '' : draft.expiry_date);
  const [reading, setReading] = useState(false);
  const [message, setMessage] = useState<{ text: string; warn: boolean } | null>(null);
  const estimate = estimateFor(draft, rules, today);

  async function photo(file: File) {
    setReading(true);
    setMessage(null);
    const result = await readDate(extract, file);
    setReading(false);
    if (result.status !== 'ok') {
      setMessage({ text: READ_FAILURE_MESSAGES[result.failure], warn: true });
      return;
    }
    const read = applyReadDate(result.date);
    if (!read) {
      setMessage({ text: 'No date found in that photo. Try a closer shot.', warn: true });
      return;
    }
    setDate(read.expiry_date);
    setChoice(read.expiry_kind === 'use_by' ? 'use_by' : 'best_before');
    setMessage(
      read.low
        ? { text: 'Not sure about this date. Please check it.', warn: true }
        : { text: `Read “${result.date.expiry_text ?? fullDate(read.expiry_date)}”.`, warn: false },
    );
  }

  return (
    <BottomSheet title={name} onClose={onClose} closeButton>
      <div className="sheet-form">
        <DateChoicePicker
          value={choice}
          withNone={false}
          onChange={(c) => c !== 'none' && setChoice(c)}
        />
        <input
          type="date"
          className="text-input"
          aria-label={choice === 'use_by' ? 'Use by date' : 'Best before date'}
          value={date}
          onChange={(e) => setDate(e.target.value)}
        />
        {message && (
          <p className={message.warn ? 'flag-hint' : 'review-hint'} role="status">
            {message.text}
          </p>
        )}
        <div className="stack-actions">
          <button
            type="button"
            className="button block"
            disabled={!date}
            onClick={() => onSave({ expiry_date: date, expiry_kind: choice })}
          >
            Save date
          </button>
          {extract && (
            <PhotoButtons
              onFile={(f) => void photo(f)}
              disabled={reading}
              takeLabel={reading ? 'Reading the date…' : 'Photo of the date'}
              className="button secondary block"
            />
          )}
          {estimate && (
            <button
              type="button"
              className="button secondary block"
              onClick={() => onSave({ expiry_date: estimate, expiry_kind: 'estimated' })}
            >
              Estimate it: good until {fullDate(estimate, true)}
            </button>
          )}
          {draft.expiry_date && (
            <button
              type="button"
              className="button secondary block"
              onClick={() => onSave({ expiry_date: '', expiry_kind: 'best_before' })}
            >
              No date
            </button>
          )}
        </div>
      </div>
    </BottomSheet>
  );
}
