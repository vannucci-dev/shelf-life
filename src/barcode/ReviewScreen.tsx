import { useEffect, useMemo, useRef, useState } from 'react';
import { DiscardSheet } from '../add/DiscardSheet';
import { chipDate } from '../add/addText';
import { SelectButton } from '../add/fields';
import { SHELF_LIFE_RULES, toLocalIsoDate, type Item, type ShelfLifeRule } from '../domain';
import { useRepository } from '../inventory/repositoryContext';
import { LOCATION_LABELS, LOCATION_SELECT_OPTIONS } from '../inventory/locations';
import { useOnlineStatus } from '../pwa/useOnlineStatus';
import { PhotoButtons } from '../photo/PhotoButtons';
import { LOW_CONFIDENCE } from '../photo/photoDraft';
import { READ_FAILURE_MESSAGES, readLabel } from '../photo/readPhoto';
import type { ExtractRemote } from '../photo/remote';
import { batchTray, useBatchTray } from '../scanner/batchTray';
import { CloseIcon, ScanFrameIcon, ScreenHeader, WifiOffIcon } from '../ui';
import { DateSheet } from './DateSheet';
import { DuplicateSheet } from './DuplicateSheet';
import { lookupProduct, type LookupResult } from './lookup';
import type { BarcodeRemote } from './remote';
import {
  formatBarcode,
  incrementedQuantity,
  initialDraft,
  overrideFor,
  toNewItem,
  validateDraft,
  waitingName,
  type Draft,
  type DraftProblem,
} from './reviewDraft';

/** Scanned offline and not known on this phone: added under a stand-in name, filled in later. */
function isWaiting(e: Pick<Entry, 'lookup' | 'draft'>): boolean {
  return (
    e.lookup?.status === 'unavailable' && e.lookup.reason === 'offline' && !e.draft?.name.trim()
  );
}

/** Where a found name came from, after the pack size on the row. */
const SOURCE_LABELS: Record<Extract<LookupResult, { status: 'found' }>['source'], string> = {
  server: 'Open Food Facts',
  cache: 'scanned before',
  override: 'your saved name',
  inventory: 'from an earlier item',
};

const PROBLEM_MESSAGES: Record<DraftProblem, string> = {
  name: 'Say what it is, or remove this scan.',
  quantity: 'Quantity must be zero or more.',
};

export interface Entry {
  code: string;
  count: number;
  lookup: LookupResult | null;
  /** Active items from this barcode, newest first (Req 9.4). */
  matches: Item[];
  initial: Draft | null;
  draft: Draft | null;
  /** Whether the user has answered the duplicate sheet for this row. */
  asked: boolean;
  /** A label photo being read for this code, and what came of it (Req 9.3). */
  photo?: { busy: boolean; message?: string; warn?: boolean };
}

interface Props {
  /** `null` when this build has no backend. */
  remote: BarcodeRemote | null;
  /** Photo extraction for the date and label photos; `null` without a backend. */
  extract?: ExtractRemote | null;
  /** Called after the batch is saved, with how many items went in. */
  onDone: (added: number) => void;
  /** Back to the scanner, keeping the batch. */
  onScanMore: () => void;
  /** Leaves after the batch is discarded or was empty. */
  onClose: () => void;
  rules?: readonly ShelfLifeRule[];
}

function quantityTextOf(lookup: LookupResult | null) {
  return lookup?.status === 'found' ? lookup.details.quantity_text : undefined;
}

/**
 * Check your items (ReviewBatch boards, Req 9.1–9.6, 13.7): the scanned batch
 * looked up together. Each row has its location and date; unknown barcodes ask
 * what they are, and a code that matches an item already at home asks whether
 * to add to it, keep it separate or remove the scan.
 */
export function ReviewScreen({
  remote,
  extract = null,
  onDone,
  onScanMore,
  onClose,
  rules = SHELF_LIFE_RULES,
}: Props) {
  const repo = useRepository();
  const online = useOnlineStatus();
  const tray = useBatchTray();
  const [entries, setEntries] = useState<Entry[]>(() =>
    tray.map((t) => ({
      code: t.code,
      count: t.count,
      lookup: null,
      matches: [],
      initial: null,
      draft: null,
      asked: false,
    })),
  );
  const [problems, setProblems] = useState<Record<string, DraftProblem>>({});
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [dateFor, setDateFor] = useState<string | null>(null);
  const [duplicateFor, setDuplicateFor] = useState<{ code: string; thenSave: boolean } | null>(
    null,
  );
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const categories = useMemo(() => new Set(rules.map((r) => r.category)), [rules]);
  const today = toLocalIsoDate();
  const onlineRef = useRef(online);
  useEffect(() => {
    onlineRef.current = online;
  }, [online]);

  async function resolve(code: string, count: number) {
    try {
      const [lookup, all] = await Promise.all([
        lookupProduct(code, { repo, remote, online: onlineRef.current }),
        repo.items.listByProduct(code),
      ]);
      const matches = all.filter((i) => i.status === 'active');
      const initial = initialDraft(lookup, count, matches, rules);
      setEntries((list) =>
        list.map((e) => {
          if (e.code !== code) return e;
          // A retry keeps what the user already set: the date, and a typed name if still unknown.
          const before = e.draft;
          const draft: Draft = before
            ? {
                ...initial,
                expiry_date: before.expiry_date,
                expiry_kind: before.expiry_kind,
                ...(lookup.status === 'found'
                  ? {}
                  : { name: before.name, location: before.location }),
              }
            : initial;
          return { ...e, lookup, matches, initial, draft };
        }),
      );
    } catch (error) {
      console.error('barcode lookup failed', error);
      const lookup: LookupResult = { status: 'unavailable', reason: 'error' };
      setEntries((list) =>
        list.map((e) =>
          e.code === code
            ? {
                ...e,
                lookup,
                initial: initialDraft(lookup, e.count, [], rules),
                draft: e.draft ?? initialDraft(lookup, e.count, [], rules),
              }
            : e,
        ),
      );
    }
  }

  // Look the codes up one at a time: kinder to Open Food Facts, and rows fill in as answers arrive.
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void (async () => {
      for (const e of entries) await resolve(e.code, e.count);
    })();
    // Runs once for the batch as it was when the screen opened.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Back online: look up the codes that were waiting for a connection (ReviewOffline board).
  const wasOnline = useRef(online);
  useEffect(() => {
    if (online && !wasOnline.current) {
      for (const e of entries) {
        if (e.lookup?.status === 'unavailable' && e.lookup.reason === 'offline') {
          void resolve(e.code, e.count);
        }
      }
    }
    wasOnline.current = online;
    // Only reacts to the connection coming back.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [online]);

  function edit(code: string, patch: Partial<Draft>) {
    setEntries((list) =>
      list.map((e) => (e.code === code && e.draft ? { ...e, draft: { ...e.draft, ...patch } } : e)),
    );
    setProblems((current) => {
      const next = { ...current };
      delete next[code];
      return next;
    });
  }

  function setPhoto(code: string, photo: Entry['photo']) {
    setEntries((list) => list.map((e) => (e.code === code ? { ...e, photo } : e)));
  }

  async function photoOfLabel(code: string, file: File) {
    setPhoto(code, { busy: true });
    const result = await readLabel(extract, file);
    if (result.status !== 'ok') {
      setPhoto(code, { busy: false, message: READ_FAILURE_MESSAGES[result.failure], warn: true });
      return;
    }
    const item = result.item;
    const patch: Partial<Draft> = { name: item.name, location: item.suggested_location };
    if (item.category && categories.has(item.category)) patch.category = item.category;
    if (item.quantity !== null) {
      patch.quantity = String(item.quantity);
      patch.unit = item.unit ?? '';
    }
    if (item.expiry_date && item.expiry_kind !== 'none') {
      patch.expiry_date = item.expiry_date;
      patch.expiry_kind = item.expiry_kind;
    }
    edit(code, patch);
    const low = item.confidence.name < LOW_CONFIDENCE;
    setPhoto(code, {
      busy: false,
      message: low ? 'Not sure about the name. Please check it.' : 'Filled in from the label.',
      warn: low,
    });
  }

  function remove(code: string) {
    batchTray.remove(code);
    setEntries((list) => list.filter((e) => e.code !== code));
  }

  function choose(code: string, mode: Draft['mode']) {
    setEntries((list) =>
      list.map((e) =>
        e.code === code && e.draft ? { ...e, asked: true, draft: { ...e.draft, mode } } : e,
      ),
    );
  }

  const pending = entries.filter((e) => !e.lookup || !e.draft).length;
  const total = entries.reduce((n, e) => n + e.count, 0);

  /** Asks about the next duplicate still unanswered, or saves when there is none. */
  function add(list: readonly Entry[] = entries) {
    const found: Record<string, DraftProblem> = {};
    for (const e of list) {
      const problem = e.draft && !isWaiting(e) && validateDraft(e.draft);
      if (problem) found[e.code] = problem;
    }
    setProblems(found);
    if (Object.keys(found).length) return;
    const unanswered = list.find((e) => e.matches.length > 0 && !e.asked);
    if (unanswered) {
      setDuplicateFor({ code: unanswered.code, thenSave: true });
      return;
    }
    void save(list);
  }

  async function save(list: readonly Entry[]) {
    setSaving(true);
    setSaveError(null);
    try {
      let added = 0;
      for (const e of list) {
        const draft = isWaiting(e) ? { ...e.draft!, name: waitingName(e.code) } : e.draft!;
        const match = e.matches[0];
        if (draft.mode === 'increment' && match) {
          const quantity = incrementedQuantity(match, quantityTextOf(e.lookup), e.count);
          await repo.items.update(match.id, { quantity });
        } else {
          await repo.items.create(toNewItem(e.code, draft));
          const override = !isWaiting(e) && overrideFor(e.code, e.lookup!, e.initial!, draft);
          if (override) await repo.overrides.save(override);
        }
        added += e.count;
        batchTray.remove(e.code);
      }
      onDone(added);
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'Could not add the items.');
      setSaving(false);
    }
  }

  function close() {
    if (entries.length > 0) setConfirmDiscard(true);
    else onClose();
  }

  const header = (
    <ScreenHeader id="review-heading" title="Check your items" caption={false} onClose={close} />
  );

  if (entries.length === 0) {
    return (
      <>
        {header}
        <div className="review-empty">
          <p className="muted">Nothing to check yet. Scan some barcodes first.</p>
          <button type="button" className="button" onClick={onScanMore}>
            Scan barcodes
          </button>
        </div>
      </>
    );
  }

  const dateEntry = entries.find((e) => e.code === dateFor && e.draft);
  const duplicate = entries.find((e) => e.code === duplicateFor?.code && e.draft);

  return (
    <>
      {header}
      <div className="review">
        {pending > 0 && (
          <p className="review-status" role="status">
            <span className="spinner" aria-hidden="true" />
            Looking up {entries.length} {entries.length === 1 ? 'barcode' : 'barcodes'}…
          </p>
        )}
        {!online && (
          <div className="review-offline">
            <span className="review-offline-icon" aria-hidden="true">
              <WifiOffIcon size={20} />
            </span>
            <span>
              <span className="review-offline-title">You’re offline</span>
              <span className="review-offline-text">
                Products you’ve scanned before are filled in. The others get their names when you’re
                back online.
              </span>
            </span>
          </div>
        )}

        <ul className="review-list" aria-label="Scanned items">
          {entries.map((entry) => (
            <ReviewRow
              key={entry.code}
              entry={entry}
              today={today}
              problem={problems[entry.code]}
              canReadPhotos={extract !== null}
              onEdit={(patch) => edit(entry.code, patch)}
              onRemove={() => remove(entry.code)}
              onRetry={() => void resolve(entry.code, entry.count)}
              onDate={() => setDateFor(entry.code)}
              onDuplicate={() => setDuplicateFor({ code: entry.code, thenSave: false })}
              onPhotoOfLabel={(file) => void photoOfLabel(entry.code, file)}
            />
          ))}
        </ul>

        {saveError && (
          <p className="form-error" role="alert">
            {saveError}
          </p>
        )}
      </div>

      <div className="action-bar">
        <button type="button" className="button secondary" onClick={onScanMore}>
          Scan more
        </button>
        <button
          type="button"
          className="button grow"
          disabled={pending > 0 || saving}
          onClick={() => add()}
        >
          {pending > 0
            ? 'Looking up…'
            : saving
              ? 'Adding…'
              : `Add ${total} ${total === 1 ? 'item' : 'items'}`}
        </button>
      </div>

      {dateEntry && (
        <DateSheet
          name={dateEntry.draft!.name || formatBarcode(dateEntry.code)}
          draft={dateEntry.draft!}
          rules={rules}
          extract={extract}
          onSave={(patch) => {
            edit(dateEntry.code, patch);
            setDateFor(null);
          }}
          onClose={() => setDateFor(null)}
        />
      )}

      {duplicate && (
        <DuplicateSheet
          entry={duplicate}
          today={today}
          onChoose={(choice) => {
            const thenSave = duplicateFor?.thenSave ?? false;
            setDuplicateFor(null);
            if (choice === 'remove') {
              remove(duplicate.code);
              const rest = entries.filter((e) => e.code !== duplicate.code);
              if (thenSave && rest.length) add(rest);
              return;
            }
            choose(duplicate.code, choice);
            if (thenSave) {
              add(
                entries.map((e) =>
                  e.code === duplicate.code
                    ? { ...e, asked: true, draft: { ...e.draft!, mode: choice } }
                    : e,
                ),
              );
            }
          }}
          onClose={() => setDuplicateFor(null)}
        />
      )}

      {confirmDiscard && (
        <DiscardSheet
          count={total}
          onDiscard={() => {
            batchTray.clear();
            onClose();
          }}
          onKeep={() => setConfirmDiscard(false)}
        />
      )}
    </>
  );
}

interface RowProps {
  entry: Entry;
  today: string;
  problem: DraftProblem | undefined;
  canReadPhotos: boolean;
  onEdit: (patch: Partial<Draft>) => void;
  onRemove: () => void;
  onRetry: () => void;
  onDate: () => void;
  onDuplicate: () => void;
  onPhotoOfLabel: (file: File) => void;
}

function ReviewRow({
  entry,
  today,
  problem,
  canReadPhotos,
  onEdit,
  onRemove,
  onRetry,
  onDate,
  onDuplicate,
  onPhotoOfLabel,
}: RowProps) {
  const { code, count, lookup, draft, matches, photo } = entry;
  const label = `Barcode ${code}`;

  if (!lookup || !draft) {
    return (
      <li className="review-row review-row-loading" aria-label={label} aria-busy="true">
        <span className="spinner spinner-muted" aria-hidden="true" />
        <span className="skeleton-lines">
          <span className="skeleton-line" />
          <span className="skeleton-line short" />
        </span>
        <span className="visually-hidden">Looking up {formatBarcode(code)}</span>
      </li>
    );
  }

  const found = lookup.status === 'found' ? lookup : null;
  const waiting = isWaiting(entry);
  const failed = lookup.status === 'unavailable' && lookup.reason === 'error';
  const match = matches[0];
  const times = count > 1 ? ` ×${count}` : '';
  const shown = draft.name || formatBarcode(code);
  const adding = match && entry.asked && draft.mode === 'increment';
  const nameId = `name-${code}`;
  const remove = (
    <button
      type="button"
      className="review-remove"
      aria-label={`Remove ${found ? draft.name : `barcode ${formatBarcode(code)}`} from batch`}
      onClick={onRemove}
    >
      <CloseIcon size={16} />
    </button>
  );

  return (
    <li className="review-row" aria-label={label}>
      <div className="review-row-head">
        <span className="review-row-text">
          <span className={waiting ? 'review-row-title waiting' : 'review-row-title'}>
            {found
              ? `${draft.name}${times}`
              : waiting
                ? `Barcode ${formatBarcode(code)}${times}`
                : `We don’t know this one${times}`}
          </span>
          <span className="review-row-meta">
            {found
              ? [found.details.quantity_text, SOURCE_LABELS[found.source]]
                  .filter(Boolean)
                  .join(' · ')
              : waiting
                ? 'Name comes when online'
                : `Barcode ${formatBarcode(code)}`}
          </span>
        </span>
        {waiting && <span className="status-chip chip-waiting">Waiting</span>}
        {!found && !waiting && (
          <span className="review-unknown-icon" aria-hidden="true">
            <ScanFrameIcon />
          </span>
        )}
        {remove}
      </div>

      {!found && !waiting && (
        <div className="review-name">
          <label className="form-label small" htmlFor={nameId}>
            What is it?
          </label>
          <input
            id={nameId}
            className="text-input"
            placeholder="e.g. Oat drink"
            autoComplete="off"
            value={draft.name}
            onChange={(e) => onEdit({ name: e.target.value })}
            aria-invalid={problem === 'name' ? true : undefined}
          />
          <span className="review-hint">
            {failed
              ? 'The lookup didn’t work. Name it, or look it up again.'
              : lookup.status === 'unavailable' && lookup.reason === 'signed_out'
                ? 'Sign in (Settings › Account) to look up new barcodes. We’ll remember this one.'
                : 'We’ll remember this barcode next time.'}
          </span>
        </div>
      )}

      {match && (
        <button type="button" className="review-chip" onClick={onDuplicate}>
          {adding
            ? `Adds to the one in your ${LOCATION_LABELS[match.location]}`
            : `Already in your ${LOCATION_LABELS[match.location]}`}
        </button>
      )}

      {!adding && (
        <div className="review-row-buttons">
          <SelectButton
            className="select-button mini"
            label={`Location for ${shown}`}
            value={draft.location}
            options={LOCATION_SELECT_OPTIONS}
            onChange={(location) => onEdit({ location })}
          />
          <button
            type="button"
            className="mini-button"
            aria-label={`Date for ${shown}: ${chipDate(draft.expiry_date ? draft.expiry_kind : 'none', draft.expiry_date, today)}`}
            onClick={onDate}
          >
            {chipDate(draft.expiry_date ? draft.expiry_kind : 'none', draft.expiry_date, today)}
          </button>
          {failed && (
            <button type="button" className="mini-button" onClick={onRetry}>
              Look it up again
            </button>
          )}
          {!found && !waiting && canReadPhotos && (
            <PhotoButtons
              onFile={onPhotoOfLabel}
              disabled={photo?.busy}
              takeLabel={photo?.busy ? 'Reading…' : 'Photo of label'}
              className="mini-button"
            />
          )}
        </div>
      )}

      {photo?.message && (
        <p className={photo.warn ? 'flag-hint' : 'review-hint'} role="status">
          {photo.message}
        </p>
      )}
      {problem && <p className="form-error">{PROBLEM_MESSAGES[problem]}</p>}
    </li>
  );
}
