import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  LOCATIONS,
  SHELF_LIFE_RULES,
  formatShortDate,
  toLocalIsoDate,
  type Item,
  type Location,
  type ShelfLifeRule,
} from '../domain';
import { useRepository } from '../inventory/repositoryContext';
import { LOCATION_LABELS } from '../inventory/locations';
import { useOnlineStatus } from '../pwa/useOnlineStatus';
import { PhotoButtons } from '../photo/PhotoButtons';
import { LOW_CONFIDENCE, applyReadDate } from '../photo/photoDraft';
import { READ_FAILURE_MESSAGES, readDate, readLabel } from '../photo/readPhoto';
import type { ExtractRemote } from '../photo/remote';
import { batchTray, useBatchTray } from '../scanner/batchTray';
import { lookupProduct, type LookupResult } from './lookup';
import type { BarcodeRemote } from './remote';
import {
  estimateFor,
  incrementedQuantity,
  initialDraft,
  overrideFor,
  toNewItem,
  validateDraft,
  type DatedKind,
  type Draft,
  type DraftProblem,
} from './reviewDraft';

const DATE_KINDS: readonly { id: DatedKind; label: string }[] = [
  { id: 'best_before', label: 'Best before' },
  { id: 'use_by', label: 'Use by' },
  { id: 'estimated', label: 'My estimate' },
];

const UNAVAILABLE_MESSAGES: Record<
  Extract<LookupResult, { status: 'unavailable' }>['reason'],
  string
> = {
  offline:
    'You’re offline, so this barcode can’t be looked up. Type what it is and it’ll be remembered.',
  signed_out: 'Sign in (Settings › Account) to look up new barcodes. For now, type what it is.',
  no_backend: 'Barcode lookup isn’t set up here. Type what it is and it’ll be remembered.',
  error: 'The lookup didn’t work. Try again, or type what it is.',
};

const SOURCE_LABELS: Record<Extract<LookupResult, { status: 'found' }>['source'], string> = {
  server: 'Found on Open Food Facts',
  cache: 'Found',
  override: 'Your saved details',
  inventory: 'From an earlier item',
};

const PROBLEM_MESSAGES: Record<DraftProblem, string> = {
  name: 'Give it a name.',
  quantity: 'Quantity must be zero or more.',
};

/** "ground_spices" → "Ground spices". */
function categoryLabel(category: string) {
  const text = category.replace(/_/g, ' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

interface Entry {
  code: string;
  count: number;
  lookup: LookupResult | null;
  /** Active items from this barcode, newest first (Req 9.4). */
  matches: Item[];
  initial: Draft | null;
  draft: Draft | null;
  /** A photo being read for this code, and what came of the last one (Req 9.2, 9.3). */
  photo?: { busy: 'date' | 'label' | null; message?: string; warn?: boolean };
}

interface Props {
  /** `null` when this build has no backend. */
  remote: BarcodeRemote | null;
  /** Photo extraction for "Photo of date" and "Photo of front label"; `null` without a backend. */
  extract?: ExtractRemote | null;
  /** Called after the batch is saved, with the location of the first item. */
  onDone: (location: Location | undefined) => void;
  /** Back to the scanner, keeping the batch. */
  onBack: () => void;
  rules?: readonly ShelfLifeRule[];
}

/**
 * Turns the scanned batch into drafts to confirm together (Req 9.1–9.6,
 * design §4.2). Each code is looked up on the device first, then on our server.
 */
export function ReviewScreen({
  remote,
  extract = null,
  onDone,
  onBack,
  rules = SHELF_LIFE_RULES,
}: Props) {
  const repo = useRepository();
  const online = useOnlineStatus();
  const tray = useBatchTray();
  const [entries, setEntries] = useState<Entry[]>(() =>
    tray.map((t) => ({ ...t, lookup: null, matches: [], initial: null, draft: null })),
  );
  const [problems, setProblems] = useState<Record<string, DraftProblem>>({});
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const categories = useMemo(() => [...new Set(rules.map((r) => r.category))].sort(), [rules]);
  const onlineRef = useRef(online);
  useEffect(() => {
    onlineRef.current = online;
  }, [online]);

  async function resolve(code: string, count: number) {
    const [lookup, all] = await Promise.all([
      lookupProduct(code, { repo, remote, online: onlineRef.current }),
      repo.items.listByProduct(code),
    ]);
    const matches = all.filter((i) => i.status === 'active');
    const initial = initialDraft(lookup, count, matches, rules);
    setEntries((list) =>
      list.map((e) =>
        e.code === code ? { ...e, lookup, matches, initial, draft: e.draft ?? initial } : e,
      ),
    );
  }

  // Look codes up one at a time: kinder to Open Food Facts, and results still appear as they arrive.
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void (async () => {
      for (const e of entries) {
        try {
          await resolve(e.code, e.count);
        } catch (error) {
          console.error('barcode lookup failed', error);
          setEntries((list) =>
            list.map((x) =>
              x.code === e.code
                ? {
                    ...x,
                    lookup: { status: 'unavailable', reason: 'error' },
                    initial: initialDraft({ status: 'not_found' }, x.count, [], rules),
                    draft: initialDraft({ status: 'not_found' }, x.count, [], rules),
                  }
                : x,
            ),
          );
        }
      }
    })();
    // Runs once for the batch as it was when the screen opened.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function retry(entry: Entry) {
    setEntries((list) =>
      list.map((e) => (e.code === entry.code ? { ...e, lookup: null, draft: null } : e)),
    );
    try {
      await resolve(entry.code, entry.count);
    } catch {
      setEntries((list) =>
        list.map((e) =>
          e.code === entry.code
            ? { ...e, lookup: { status: 'unavailable', reason: 'error' }, draft: entry.draft }
            : e,
        ),
      );
    }
  }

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

  async function photoOfDate(code: string, file: File) {
    setPhoto(code, { busy: 'date' });
    const result = await readDate(extract, file);
    if (result.status !== 'ok') {
      setPhoto(code, { busy: null, message: READ_FAILURE_MESSAGES[result.failure], warn: true });
      return;
    }
    const read = applyReadDate(result.date);
    if (!read) {
      setPhoto(code, {
        busy: null,
        message: 'No expiry date found in that photo. Try a closer shot, or use an estimate.',
        warn: true,
      });
      return;
    }
    edit(code, { expiry_date: read.expiry_date, expiry_kind: read.expiry_kind });
    setPhoto(code, {
      busy: null,
      message: read.low
        ? 'Not sure about this date. Please check it.'
        : `Read “${result.date.expiry_text ?? read.expiry_date}”.`,
      warn: read.low,
    });
  }

  async function photoOfLabel(code: string, file: File) {
    setPhoto(code, { busy: 'label' });
    const result = await readLabel(extract, file);
    if (result.status !== 'ok') {
      setPhoto(code, { busy: null, message: READ_FAILURE_MESSAGES[result.failure], warn: true });
      return;
    }
    const item = result.item;
    const patch: Partial<Draft> = { name: item.name, location: item.suggested_location };
    if (item.category && categories.includes(item.category)) patch.category = item.category;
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
      busy: null,
      message: low
        ? 'Not sure about the name. Please check it.'
        : 'Filled in from the label. Check it, and it’ll be remembered for this barcode.',
      warn: low,
    });
  }

  function remove(code: string) {
    batchTray.remove(code);
    setEntries((list) => list.filter((e) => e.code !== code));
  }

  const ready = entries.length > 0 && entries.every((e) => e.draft);

  async function confirm() {
    const found: Record<string, DraftProblem> = {};
    for (const e of entries) {
      const problem = e.draft && validateDraft(e.draft);
      if (problem) found[e.code] = problem;
    }
    setProblems(found);
    if (Object.keys(found).length) return;

    setSaving(true);
    setSaveError(null);
    try {
      let firstLocation: Location | undefined;
      for (const e of entries) {
        const draft = e.draft!;
        const match = e.matches[0];
        if (draft.mode === 'increment' && match) {
          const quantity = incrementedQuantity(match, quantityTextOf(e.lookup), e.count);
          await repo.items.update(match.id, { quantity });
          firstLocation ??= match.location;
        } else {
          await repo.items.create(toNewItem(e.code, draft));
          const override = overrideFor(e.code, e.lookup!, e.initial!, draft);
          if (override) await repo.overrides.save(override);
          firstLocation ??= draft.location;
        }
        batchTray.remove(e.code);
      }
      onDone(firstLocation);
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'Could not save the batch.');
      setSaving(false);
    }
  }

  if (entries.length === 0) {
    return (
      <div className="review">
        <p className="muted">Nothing to review. Scan some barcodes first.</p>
        <button type="button" className="button" onClick={onBack}>
          Back to scanning
        </button>
      </div>
    );
  }

  const total = entries.reduce((n, e) => n + e.count, 0);

  return (
    <div className="review">
      <ul className="review-list">
        {entries.map((entry) => (
          <ReviewCard
            key={entry.code}
            entry={entry}
            categories={categories}
            rules={rules}
            problem={problems[entry.code]}
            onEdit={(patch) => edit(entry.code, patch)}
            onRemove={() => remove(entry.code)}
            onRetry={() => void retry(entry)}
            canReadPhotos={extract !== null}
            onPhotoOfDate={(file) => void photoOfDate(entry.code, file)}
            onPhotoOfLabel={(file) => void photoOfLabel(entry.code, file)}
          />
        ))}
      </ul>

      {saveError && (
        <p className="form-error" role="alert">
          {saveError}
        </p>
      )}
      <div className="form-actions review-actions">
        <button type="button" className="button secondary" onClick={onBack}>
          Scan more
        </button>
        <button
          type="button"
          className="button"
          disabled={!ready || saving}
          onClick={() => void confirm()}
        >
          {saving ? 'Saving…' : `Add ${total} ${total === 1 ? 'item' : 'items'}`}
        </button>
      </div>
    </div>
  );
}

function quantityTextOf(lookup: LookupResult | null) {
  return lookup?.status === 'found' ? lookup.details.quantity_text : undefined;
}

interface CardProps {
  entry: Entry;
  categories: readonly string[];
  rules: readonly ShelfLifeRule[];
  problem: DraftProblem | undefined;
  onEdit: (patch: Partial<Draft>) => void;
  onRemove: () => void;
  onRetry: () => void;
  /** False in a build with no backend, where the photo buttons would only fail. */
  canReadPhotos: boolean;
  onPhotoOfDate: (file: File) => void;
  onPhotoOfLabel: (file: File) => void;
}

function ReviewCard({
  entry,
  categories,
  rules,
  problem,
  onEdit,
  onRemove,
  onRetry,
  canReadPhotos,
  onPhotoOfDate,
  onPhotoOfLabel,
}: CardProps) {
  const id = useId();
  const { code, count, lookup, draft, matches, photo } = entry;
  const busy = photo?.busy ?? null;
  const label = `Barcode ${code}`;

  if (!lookup || !draft) {
    return (
      <li className="review-card" aria-label={label} aria-busy="true">
        <div className="review-head">
          <span className="tray-code">{code}</span>
          <button type="button" className="chip" aria-label={`Remove ${code}`} onClick={onRemove}>
            ✕
          </button>
        </div>
        <p className="muted">Looking up…</p>
      </li>
    );
  }

  const match = matches[0];
  const found = lookup.status === 'found' ? lookup : null;
  const today = toLocalIsoDate();
  const estimate = estimateFor(draft, rules, today);
  const facts = found
    ? [found.details.brand, found.details.quantity_text].filter(Boolean).join(' · ')
    : '';

  return (
    <li className="review-card" aria-label={label}>
      <div className="review-head">
        <span className="review-title">
          {found ? found.details.name : code}
          {count > 1 && <span className="muted"> ×{count}</span>}
        </span>
        <button type="button" className="chip" aria-label={`Remove ${code}`} onClick={onRemove}>
          ✕
        </button>
      </div>

      {found ? (
        <p className="muted review-source">
          {SOURCE_LABELS[found.source]}
          {facts && ` · ${facts}`}
        </p>
      ) : (
        <>
          <p className="review-source">
            {lookup.status === 'not_found'
              ? 'Not in Open Food Facts. Type what it is and Shelf Life will remember it for next time.'
              : lookup.status === 'unavailable'
                ? UNAVAILABLE_MESSAGES[lookup.reason]
                : ''}
          </p>
          <div className="chip-row">
            {lookup.status === 'unavailable' &&
              (lookup.reason === 'offline' || lookup.reason === 'error') && (
                <button type="button" className="chip" onClick={onRetry}>
                  Try again
                </button>
              )}
            {canReadPhotos && draft.mode === 'new' && (
              <PhotoButtons
                onFile={onPhotoOfLabel}
                disabled={busy !== null}
                takeLabel={busy === 'label' ? 'Reading label…' : 'Photo of front label'}
                className="chip"
              />
            )}
          </div>
        </>
      )}

      {match && (
        <fieldset className="review-choice">
          <legend>
            You already have {matches.length === 1 ? 'this' : `${matches.length} of these`} in{' '}
            {LOCATION_LABELS[match.location]}
            {match.quantity !== undefined &&
              ` (${match.quantity}${match.unit ? ` ${match.unit}` : ''})`}
          </legend>
          <label className="check">
            <input
              type="radio"
              name={`${id}-mode`}
              checked={draft.mode === 'increment'}
              onChange={() => onEdit({ mode: 'increment' })}
            />
            +1 quantity
            <span className="muted">
              {' '}
              (now {incrementedQuantity(match, quantityTextOf(lookup), count)}
              {match.unit ? ` ${match.unit}` : ''})
            </span>
          </label>
          <label className="check">
            <input
              type="radio"
              name={`${id}-mode`}
              checked={draft.mode === 'new'}
              onChange={() => onEdit({ mode: 'new' })}
            />
            New entry with its own date
          </label>
        </fieldset>
      )}

      {draft.mode === 'new' && (
        <div className="item-form">
          <label className="field">
            <span>Name</span>
            <input
              value={draft.name}
              onChange={(e) => onEdit({ name: e.target.value })}
              autoComplete="off"
              aria-invalid={problem === 'name' ? true : undefined}
            />
          </label>

          <div className="field-row">
            <label className="field">
              <span>Location</span>
              <select
                value={draft.location}
                onChange={(e) => onEdit({ location: e.target.value as Location })}
              >
                {LOCATIONS.map((l) => (
                  <option key={l} value={l}>
                    {LOCATION_LABELS[l]}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Type</span>
              <select value={draft.category} onChange={(e) => onEdit({ category: e.target.value })}>
                <option value="">Other</option>
                {categories.map((c) => (
                  <option key={c} value={c}>
                    {categoryLabel(c)}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="field-row">
            <label className="field">
              <span>Quantity</span>
              <input
                type="number"
                inputMode="decimal"
                min={0}
                step="any"
                value={draft.quantity}
                onChange={(e) => onEdit({ quantity: e.target.value })}
                aria-invalid={problem === 'quantity' ? true : undefined}
              />
            </label>
            <label className="field">
              <span>Unit</span>
              <input
                value={draft.unit}
                placeholder="g, L, jar…"
                onChange={(e) => onEdit({ unit: e.target.value })}
                autoComplete="off"
              />
            </label>
          </div>

          <div className="field-row">
            <label className="field">
              <span>Expiry date</span>
              <input
                type="date"
                value={draft.expiry_date}
                onChange={(e) =>
                  onEdit({
                    expiry_date: e.target.value,
                    expiry_kind:
                      draft.expiry_kind === 'estimated' ? 'best_before' : draft.expiry_kind,
                  })
                }
              />
            </label>
            {draft.expiry_date && (
              <label className="field">
                <span>Date type</span>
                <select
                  value={draft.expiry_kind}
                  onChange={(e) => onEdit({ expiry_kind: e.target.value as DatedKind })}
                >
                  {DATE_KINDS.map((k) => (
                    <option key={k.id} value={k.id}>
                      {k.label}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
          <div className="chip-row">
            {estimate && (
              <button
                type="button"
                className="chip"
                onClick={() => onEdit({ expiry_date: estimate, expiry_kind: 'estimated' })}
              >
                Estimate ({formatShortDate(estimate, { estimated: true })})
              </button>
            )}
            {canReadPhotos && (
              <PhotoButtons
                onFile={onPhotoOfDate}
                disabled={busy !== null}
                takeLabel={busy === 'date' ? 'Reading date…' : 'Photo of date'}
                className="chip"
              />
            )}
          </div>
        </div>
      )}

      {photo?.message && (
        <p className={photo.warn ? 'flag-hint' : 'muted review-source'} role="status">
          {photo.message}
        </p>
      )}

      {problem && <p className="form-error">{PROBLEM_MESSAGES[problem]}</p>}
    </li>
  );
}
