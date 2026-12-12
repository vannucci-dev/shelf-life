import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { categoryLabel, fullDate, thisNoun } from '../add/addText';
import { DateChoicePicker, LocationPicker, QuantityStepper, SelectButton } from '../add/fields';
import {
  SHELF_LIFE_RULES,
  formatShortDate,
  toLocalIsoDate,
  unitOptions,
  type Item,
  type ShelfLifeRule,
} from '../domain';
import { useRepository } from '../inventory/repositoryContext';
import { formatQuantity } from '../inventory/itemText';
import { LOCATION_LABELS } from '../inventory/locations';
import { useOnlineStatus } from '../pwa/useOnlineStatus';
import { PhotoButtons } from '../photo/PhotoButtons';
import { LOW_CONFIDENCE } from '../photo/photoDraft';
import { READ_FAILURE_MESSAGES, dateReadOutcome, readDate, readLabel } from '../photo/readPhoto';
import type { ExtractRemote } from '../photo/remote';
import { BottomSheet } from '../ui';
import { lookupProduct, type LookupResult } from './lookup';
import type { BarcodeRemote } from './remote';
import {
  categoryFor,
  estimateFor,
  formatBarcode,
  initialDraft,
  mergePatch,
  mergedQuantity,
  overrideFor,
  sameBatch,
  toNewItem,
  validateDraft,
  waitingName,
  withEstimate,
  type Draft,
  type DraftProblem,
} from './reviewDraft';

/** Where a found name came from, after the pack size. */
const SOURCE_LABELS: Record<Extract<LookupResult, { status: 'found' }>['source'], string> = {
  server: 'Open Food Facts',
  cache: 'scanned before',
  override: 'your saved name',
  inventory: 'from an earlier item',
};

const PROBLEM_MESSAGES: Record<DraftProblem, string> = {
  name: 'Say what it is, or skip this scan.',
  quantity: 'Quantity must be zero or more.',
  date: 'Add the date from the pack, or choose No date.',
};

/** "use by 12 Dec", "best before 3 Mar", "about 9 Dec". */
function dateWords(kind: Item['expiry_kind'], date: string | undefined, today: string) {
  if (!date || kind === 'none') return null;
  const when = formatShortDate(date, { reference: today });
  return kind === 'use_by'
    ? `use by ${when}`
    : kind === 'estimated'
      ? `about ${when} (estimated)`
      : `best before ${when}`;
}

export interface ScanSaved {
  name: string;
  /** Added to an item already at home instead of a new one. */
  merged: boolean;
}

interface Props {
  code: string;
  /** `null` when this build has no backend. */
  remote: BarcodeRemote | null;
  /** Photo reading for the label and date; `null` without a backend. */
  extract?: ExtractRemote | null;
  rules?: readonly ShelfLifeRule[];
  onSaved: (saved: ScanSaved) => void;
  /** Drops this scan and goes back to scanning. */
  onSkip: () => void;
}

/**
 * The item sheet that opens over the scanner after each scan (Req 9.2–9.4):
 * the lookup's name and pack size, where it goes, and a date that starts as an
 * estimate for that kind of food. An unknown barcode asks what it is right
 * here. A product already at home says so and adds to it when the dates
 * match, or keeps a separate batch with its own date when they don't. Saving
 * adds the item and the scanner carries on, so nothing is left to tidy up.
 */
export function ScanItemSheet({
  code,
  remote,
  extract = null,
  rules = SHELF_LIFE_RULES,
  onSaved,
  onSkip,
}: Props) {
  const id = useId();
  const repo = useRepository();
  const online = useOnlineStatus();
  const today = toLocalIsoDate();
  const [lookup, setLookup] = useState<LookupResult | null>(null);
  const [matches, setMatches] = useState<Item[]>([]);
  const [initial, setInitial] = useState<Draft | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  /** The date was set by hand (or from a photo), so a new name or place doesn't re-estimate it. */
  const [dateTouched, setDateTouched] = useState(false);
  /** The user picked "Add to it" or "Keep separate" themselves. */
  const [modeTouched, setModeTouched] = useState(false);
  const [problem, setProblem] = useState<DraftProblem | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [photo, setPhoto] = useState<{
    busy: boolean;
    message?: string;
    warn?: boolean;
    /** The date was read on the phone; offer Claude for a second look. */
    tryHarder?: boolean;
  }>({ busy: false });
  const lastDatePhoto = useRef<File | null>(null);
  const categories = useMemo(() => new Set(rules.map((r) => r.category)), [rules]);
  const onlineRef = useRef(online);
  useEffect(() => {
    onlineRef.current = online;
  }, [online]);

  async function resolve() {
    let result: LookupResult;
    let active: Item[] = [];
    try {
      const [found, all] = await Promise.all([
        lookupProduct(code, { repo, remote, online: onlineRef.current }),
        repo.items.listByProduct(code),
      ]);
      result = found;
      active = all.filter((i) => i.status === 'active');
    } catch (error) {
      console.error('barcode lookup failed', error);
      result = { status: 'unavailable', reason: 'error' };
    }
    const first = initialDraft(result, active, rules, today);
    setLookup(result);
    setMatches(active);
    setInitial(first);
    // A retry keeps what the user already typed or set.
    setDraft((before) =>
      before
        ? {
            ...first,
            ...(result.status === 'found'
              ? {}
              : { name: before.name, location: before.location, category: before.category }),
            ...(dateTouched
              ? { expiry_date: before.expiry_date, expiry_kind: before.expiry_kind }
              : {}),
          }
        : first,
    );
  }

  useEffect(() => {
    void resolve();
    // Once per scanned code; the sheet is re-mounted for the next one.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Back online with an unknown name: look it up again.
  const wasOnline = useRef(online);
  useEffect(() => {
    if (online && !wasOnline.current && lookup?.status === 'unavailable') void resolve();
    wasOnline.current = online;
    // Only reacts to the connection coming back.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [online]);

  const match = matches[0];

  /** Applies an edit, re-estimating an untouched date and re-choosing an untouched mode. */
  function edit(patch: Partial<Draft>, options: { dateByHand?: boolean } = {}) {
    const byHand = dateTouched || !!options.dateByHand;
    if (options.dateByHand) setDateTouched(true);
    setDraft((current) => {
      if (!current) return current;
      let next: Draft = { ...current, ...patch };
      if (!byHand && ('name' in patch || 'location' in patch || 'category' in patch)) {
        next = withEstimate(next, rules, today);
      }
      if (match && !modeTouched && !('mode' in patch)) {
        next.mode = sameBatch(match, next) ? 'increment' : 'new';
      }
      return next;
    });
    setProblem(null);
  }

  function chooseMode(mode: Draft['mode']) {
    setModeTouched(true);
    edit({ mode });
  }

  async function photoOfLabel(file: File) {
    setPhoto({ busy: true });
    const result = await readLabel(extract, file);
    if (result.status !== 'ok') {
      setPhoto({ busy: false, message: READ_FAILURE_MESSAGES[result.failure], warn: true });
      return;
    }
    const item = result.item;
    const patch: Partial<Draft> = { name: item.name, location: item.suggested_location };
    if (item.category && categories.has(item.category)) patch.category = item.category;
    if (item.quantity !== null) {
      patch.quantity = String(item.quantity);
      patch.unit = item.unit ?? '';
    }
    const dated = !!item.expiry_date && item.expiry_kind !== 'none';
    if (dated) {
      patch.expiry_date = item.expiry_date!;
      patch.expiry_kind = item.expiry_kind;
    }
    edit(patch, { dateByHand: dated });
    const low = item.confidence.name < LOW_CONFIDENCE;
    setPhoto({
      busy: false,
      message: low ? 'Not sure about the name. Please check it.' : 'Filled in from the label.',
      warn: low,
    });
  }

  async function photoOfDate(file: File, claudeOnly = false) {
    lastDatePhoto.current = file;
    setPhoto({ busy: true, message: claudeOnly ? 'Asking AI to read it…' : undefined });
    const outcome = dateReadOutcome(await readDate(extract, file, { claudeOnly }));
    if (outcome.patch) edit(outcome.patch, { dateByHand: true });
    setPhoto({
      busy: false,
      message: outcome.message,
      warn: outcome.warn,
      tryHarder: outcome.byPhone && !!extract,
    });
  }

  const offlineUnknown = lookup?.status === 'unavailable' && lookup.reason === 'offline';

  async function save() {
    if (!draft || !lookup || !initial) return;
    const merging = !!match && draft.mode === 'increment';
    const found = merging ? null : validateDraft(draft, offlineUnknown);
    if (found) {
      setProblem(found);
      return;
    }
    setSaving(true);
    setSaveError(null);
    try {
      if (merging) {
        await repo.items.update(match.id, mergePatch(match, draft));
        onSaved({ name: match.name, merged: true });
        return;
      }
      const waiting = offlineUnknown && !draft.name.trim();
      const item = toNewItem(code, waiting ? { ...draft, name: waitingName(code) } : draft);
      await repo.items.create(item);
      const override = !waiting && overrideFor(code, lookup, initial, draft);
      if (override) await repo.overrides.save(override);
      onSaved({ name: item.name, merged: false });
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'Could not add the item.');
      setSaving(false);
    }
  }

  const found = lookup?.status === 'found' ? lookup : null;
  const title = found ? found.details.name : `Barcode ${formatBarcode(code)}`;

  if (!lookup || !draft) {
    return (
      <BottomSheet title={title} onClose={onSkip} closeButton className="scan-sheet">
        <p className="review-status" role="status">
          <span className="spinner" aria-hidden="true" />
          Looking up {formatBarcode(code)}…
        </p>
      </BottomSheet>
    );
  }

  const failed = lookup.status === 'unavailable' && lookup.reason === 'error';
  const merging = !!match && draft.mode === 'increment';
  const estimate = estimateFor(draft, rules, today);
  const category = categoryFor(draft);
  const choice =
    draft.expiry_kind === 'use_by' || draft.expiry_kind === 'best_before'
      ? draft.expiry_kind
      : draft.expiry_kind === 'none'
        ? 'none'
        : null;
  const theirs = match && dateWords(match.expiry_kind, match.expiry_date, today);
  const unitChoices = unitOptions(draft.unit);
  const nameId = `${id}-name`;
  const unitId = `${id}-unit`;
  const errorId = `${id}-error`;

  return (
    <BottomSheet title={title} onClose={onSkip} closeButton className="scan-sheet">
      <div className="sheet-form scan-form">
        <p className="review-row-meta">
          {found
            ? [found.details.quantity_text, SOURCE_LABELS[found.source]].filter(Boolean).join(' · ')
            : offlineUnknown
              ? 'You’re offline. Name it now, or leave the name blank and it comes when you’re back online.'
              : failed
                ? 'The lookup didn’t work. Name it, or look it up again.'
                : lookup.status === 'unavailable' && lookup.reason === 'signed_out'
                  ? 'Sign in (Settings › Account) to look up new barcodes. We’ll remember this one.'
                  : 'We don’t know this barcode. Say what it is and we’ll remember it next time.'}
        </p>

        {(!found || failed) && (
          <div className="review-row-buttons">
            {failed && (
              <button type="button" className="mini-button" onClick={() => void resolve()}>
                Look it up again
              </button>
            )}
            {!found && extract && (
              <PhotoButtons
                onFile={(f) => void photoOfLabel(f)}
                disabled={photo.busy}
                takeLabel={photo.busy ? 'Reading…' : 'Photo of label'}
                className="mini-button"
              />
            )}
          </div>
        )}

        {match && (
          <div className="dup-card" role="group" aria-label="Already at home">
            <span className="dup-card-title">
              You already have {thisNoun(match.name)}
              {formatQuantity(match) ? `, ${formatQuantity(match)}` : ''}
            </span>
            <span className="dup-card-text">
              In the {LOCATION_LABELS[match.location]}
              {theirs ? `, ${theirs}` : ''}.
            </span>
            <div className="scan-mode">
              <button
                type="button"
                className={merging ? 'choice-button primary' : 'choice-button'}
                aria-pressed={merging}
                onClick={() => chooseMode('increment')}
              >
                <span className="choice-title">Add to it</span>
                <span className="choice-sub">
                  Becomes {mergedQuantity(match, draft)}
                  {match.unit ? ` ${match.unit}` : ''}
                </span>
              </button>
              <button
                type="button"
                className={!merging ? 'choice-button primary' : 'choice-button'}
                aria-pressed={!merging}
                onClick={() => chooseMode('new')}
              >
                <span className="choice-title">Keep separate</span>
                <span className="choice-sub">Its own batch and date</span>
              </button>
            </div>
            {!modeTouched && !merging && (
              <span className="review-hint">
                The dates differ, so it’s kept as its own batch with its own reminder.
              </span>
            )}
          </div>
        )}

        <div className="form-field">
          <label className="form-label" htmlFor={nameId}>
            {found ? 'Name' : 'What is it?'}
          </label>
          <input
            id={nameId}
            className="text-input"
            placeholder={found ? undefined : 'e.g. Oat drink'}
            autoComplete="off"
            value={draft.name}
            onChange={(e) => edit({ name: e.target.value })}
            aria-invalid={problem === 'name' ? true : undefined}
            aria-describedby={problem === 'name' ? errorId : undefined}
          />
        </div>

        <div className="add-form-qty">
          <QuantityStepper value={draft.quantity} onChange={(quantity) => edit({ quantity })} />
          <div className="form-field add-form-unit">
            <label className="form-label" htmlFor={unitId}>
              Unit
            </label>
            <SelectButton
              id={unitId}
              value={draft.unit}
              options={unitChoices}
              onChange={(unit) => edit({ unit })}
            />
          </div>
        </div>

        {!merging && (
          <LocationPicker value={draft.location} onChange={(location) => edit({ location })} />
        )}

        <div className="form-field">
          <DateChoicePicker
            value={choice}
            onChange={(c) => {
              if (c === 'none')
                edit({ expiry_kind: 'none', expiry_date: '' }, { dateByHand: true });
              else edit({ expiry_kind: c }, { dateByHand: true });
            }}
          />
          {draft.expiry_kind !== 'none' && (
            <input
              type="date"
              className="text-input"
              aria-label={
                draft.expiry_kind === 'use_by'
                  ? 'Use by date'
                  : draft.expiry_kind === 'estimated'
                    ? 'Estimated date'
                    : 'Best before date'
              }
              value={draft.expiry_date}
              onChange={(e) =>
                edit(
                  {
                    expiry_date: e.target.value,
                    // Changing an estimate means reading it off the pack.
                    ...(draft.expiry_kind === 'estimated'
                      ? { expiry_kind: 'best_before' as const }
                      : {}),
                  },
                  { dateByHand: true },
                )
              }
              aria-invalid={problem === 'date' ? true : undefined}
              aria-describedby={problem === 'date' ? errorId : undefined}
            />
          )}
          {draft.expiry_kind === 'estimated' ? (
            <div className="estimate-note" role="note">
              <span className="estimate-title">
                Estimated: good until {fullDate(draft.expiry_date, true)}
              </span>
              <span className="estimate-sub">
                {category
                  ? `${categoryLabel(category)} in the ${LOCATION_LABELS[draft.location].toLowerCase()}. `
                  : ''}
                Change it if the pack says otherwise.
              </span>
            </div>
          ) : draft.expiry_kind === 'none' ? (
            <div className="estimate-note estimate-none" role="note">
              <span className="estimate-sub">
                {estimate
                  ? 'Without a date there are no reminders.'
                  : draft.name.trim()
                    ? 'We can’t estimate this one. Add the date from the pack for reminders.'
                    : 'Say what it is and we’ll estimate a date, or add the one on the pack.'}
              </span>
            </div>
          ) : null}
          <div className="review-row-buttons">
            {draft.expiry_kind !== 'estimated' && estimate && (
              <button
                type="button"
                className="mini-button"
                onClick={() =>
                  edit({ expiry_date: estimate, expiry_kind: 'estimated' }, { dateByHand: true })
                }
              >
                Use estimate: {fullDate(estimate, true)}
              </button>
            )}
            {/* Dates are read on the phone first, so this works signed out and offline too. */}
            <PhotoButtons
              onFile={(f) => void photoOfDate(f)}
              disabled={photo.busy}
              takeLabel={photo.busy ? 'Reading…' : 'Photo of the date'}
              className="mini-button"
            />
            {photo.tryHarder && !photo.busy && (
              <button
                type="button"
                className="mini-button"
                onClick={() =>
                  lastDatePhoto.current && void photoOfDate(lastDatePhoto.current, true)
                }
              >
                Try harder with AI
              </button>
            )}
          </div>
        </div>

        {photo.message && (
          <p className={photo.warn ? 'flag-hint' : 'review-hint'} role="status">
            {photo.message}
          </p>
        )}
        {(problem || saveError) && (
          <p id={errorId} className="form-error" role="alert">
            {problem ? PROBLEM_MESSAGES[problem] : saveError}
          </p>
        )}

        <div className="stack-actions">
          <button
            type="button"
            className="button block"
            disabled={saving}
            onClick={() => void save()}
          >
            {saving ? 'Adding…' : merging ? 'Add to it and scan next' : 'Add and scan next'}
          </button>
          <button type="button" className="button secondary block" onClick={onSkip}>
            Skip this scan
          </button>
        </div>
      </div>
    </BottomSheet>
  );
}
