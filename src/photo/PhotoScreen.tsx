import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useAuthService, useAuthState } from '../auth/authContext';
import {
  LOCATIONS,
  SHELF_LIFE_RULES,
  formatShortDate,
  toLocalIsoDate,
  type Location,
  type ShelfLifeRule,
} from '../domain';
import { LOCATION_LABELS } from '../inventory/locations';
import { useRepository } from '../inventory/repositoryContext';
import { PhotoButtons } from './PhotoButtons';
import {
  draftFromExtracted,
  editDraft,
  manualDraft,
  toNewItem,
  validateDraft,
  type DatedKind,
  type DraftPatch,
  type DraftProblem,
  type PhotoDraft,
} from './photoDraft';
import { makeThumbnail, type PreparedImage } from './prepareImage';
import {
  READ_FAILURE_MESSAGES,
  isRetryable,
  preparePhoto,
  readItems,
  type ReadFailure,
} from './readPhoto';
import type { ExtractRemote, PhotoStore } from './remote';

const DATE_KINDS: readonly { id: DatedKind; label: string }[] = [
  { id: 'best_before', label: 'Best before' },
  { id: 'use_by', label: 'Use by' },
  { id: 'estimated', label: 'Estimated' },
];

const PROBLEM_MESSAGES: Record<DraftProblem, string> = {
  name: 'Give it a name.',
  quantity: 'Quantity must be zero or more.',
};

const LOW_CONFIDENCE_HINT = 'Not sure about this one. Please check it.';

/** "ground_spices" → "Ground spices". */
function categoryLabel(category: string) {
  const text = category.replace(/_/g, ' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

interface Photo extends PreparedImage {
  url: string;
}

type Stage =
  | { stage: 'pick'; error?: ReadFailure }
  | { stage: 'preparing' }
  | { stage: 'reading'; photo: Photo }
  | {
      stage: 'review';
      photo: Photo;
      drafts: PhotoDraft[];
      /** Why the drafts are a blank form rather than what the photo showed (Req 2.5). */
      failure?: ReadFailure | 'nothing_found';
    };

interface Props {
  /** `null` when this build has no backend. */
  remote: ExtractRemote | null;
  /** Where kept photos go; `null` when this build has no backend. */
  store: PhotoStore | null;
  /** Called after the drafts are saved, with the location of the first item. */
  onDone: (location: Location | undefined) => void;
  onCancel: () => void;
  rules?: readonly ShelfLifeRule[];
}

/**
 * Add items from a photo (task 13, Req 2, design §4.1): take or pick a photo,
 * read it with `/extract`, review the drafts, then add them all at once.
 * Nothing is saved until the user confirms (Req 2.2).
 */
export function PhotoScreen({ remote, store, onDone, onCancel, rules = SHELF_LIFE_RULES }: Props) {
  const repo = useRepository();
  const auth = useAuthState(useAuthService());
  const [state, setState] = useState<Stage>({ stage: 'pick' });
  const [problems, setProblems] = useState<Record<string, DraftProblem>>({});
  const [keepPhotos, setKeepPhotos] = useState(false);
  const [keepThumbnail, setKeepThumbnail] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const categories = useMemo(() => [...new Set(rules.map((r) => r.category))].sort(), [rules]);
  const today = toLocalIsoDate();
  const attempt = useRef(0);

  useEffect(() => {
    let cancelled = false;
    void repo.settings.get().then((s) => {
      if (cancelled) return;
      setKeepPhotos(s.keep_photos);
      setKeepThumbnail(s.keep_photos);
    });
    return () => {
      cancelled = true;
    };
  }, [repo]);

  // The photo lives only in memory and goes when the screen does (Req 8.2).
  const photoUrl = 'photo' in state ? state.photo.url : null;
  useEffect(() => {
    return () => {
      if (photoUrl) URL.revokeObjectURL(photoUrl);
    };
  }, [photoUrl]);

  async function read(photo: Photo) {
    const mine = ++attempt.current;
    setState({ stage: 'reading', photo });
    const result = await readItems(remote, photo.blob);
    if (mine !== attempt.current) return;
    if (result.status === 'ok' && result.items.length) {
      setState({
        stage: 'review',
        photo,
        drafts: result.items.map((item) => draftFromExtracted(item, rules, today)),
      });
    } else {
      setState({
        stage: 'review',
        photo,
        drafts: [manualDraft()],
        failure: result.status === 'ok' ? 'nothing_found' : result.failure,
      });
    }
  }

  async function onFile(file: File) {
    attempt.current++;
    setState({ stage: 'preparing' });
    setProblems({});
    setSaveError(null);
    const prepared = await preparePhoto(file);
    if (!prepared.ok) {
      setState({ stage: 'pick', error: prepared.failure });
      return;
    }
    await read({ ...prepared.photo, url: URL.createObjectURL(prepared.photo.blob) });
  }

  function setDrafts(update: (drafts: PhotoDraft[]) => PhotoDraft[]) {
    setState((s) => (s.stage === 'review' ? { ...s, drafts: update(s.drafts) } : s));
  }

  function edit(key: string, patch: DraftPatch) {
    setDrafts((list) => list.map((d) => (d.key === key ? editDraft(d, patch, rules, today) : d)));
    setProblems((current) => {
      const next = { ...current };
      delete next[key];
      return next;
    });
  }

  if (state.stage === 'pick' || state.stage === 'preparing') {
    return (
      <div className="photo">
        <p className="muted">
          Photograph one product, a few together, or a whole shelf. Shelf Life reads the names and
          dates, and you check them before anything is added.
        </p>
        {state.stage === 'pick' && state.error && (
          <p className="form-error" role="alert">
            {READ_FAILURE_MESSAGES[state.error]}
          </p>
        )}
        <div className="form-actions photo-actions">
          <PhotoButtons
            onFile={(f) => void onFile(f)}
            disabled={state.stage === 'preparing'}
            chooseLabel="Choose photo"
          />
        </div>
        {state.stage === 'preparing' && (
          <p className="muted" role="status">
            Getting the photo ready…
          </p>
        )}
        <div className="form-actions">
          <button type="button" className="button secondary" onClick={onCancel}>
            Cancel
          </button>
        </div>
      </div>
    );
  }

  const { photo } = state;
  const preview = (
    <img
      className="photo-preview"
      src={photo.url}
      alt="Your photo"
      data-width={photo.width}
      data-height={photo.height}
    />
  );

  if (state.stage === 'reading') {
    return (
      <div className="photo" aria-busy="true">
        {preview}
        <p className="muted" role="status">
          Reading the photo…
        </p>
        <button
          type="button"
          className="button secondary"
          onClick={() => {
            attempt.current++;
            setState({ stage: 'review', photo, drafts: [manualDraft()] });
          }}
        >
          Type it in instead
        </button>
      </div>
    );
  }

  const { drafts, failure } = state;
  const signedIn = auth.status === 'signed_in' && !!store;
  const failureMessage =
    failure === 'nothing_found'
      ? 'No food products found in that photo. Type the item in, or try another photo.'
      : failure
        ? `${READ_FAILURE_MESSAGES[failure]} Type the item in below${isRetryable(failure) ? ', or try again' : ''}.`
        : null;

  async function confirm() {
    const found: Record<string, DraftProblem> = {};
    for (const d of drafts) {
      const problem = validateDraft(d);
      if (problem) found[d.key] = problem;
    }
    setProblems(found);
    if (Object.keys(found).length) return;

    setSaving(true);
    setSaveError(null);
    try {
      let thumbnailPath: string | undefined;
      if (signedIn && keepThumbnail) {
        const name = crypto.randomUUID();
        const thumb = await makeThumbnail(photo.blob);
        thumbnailPath = (await store!.upload(`${name}-thumb.jpg`, thumb.blob)) ?? undefined;
        // "Keep original photos" keeps the full photo as sent for reading (Req 8.2).
        if (thumbnailPath && keepPhotos) await store!.upload(`${name}.jpg`, photo.blob);
      }
      for (const d of drafts) await repo.items.create(toNewItem(d, thumbnailPath));
      onDone(drafts[0]?.location);
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'Could not save the items.');
      setSaving(false);
    }
  }

  return (
    <div className="photo">
      {preview}
      {failureMessage && (
        <div className="photo-failure" role="alert">
          <p>{failureMessage}</p>
          {failure && failure !== 'nothing_found' && isRetryable(failure) && (
            <button type="button" className="chip" onClick={() => void read(photo)}>
              Try again
            </button>
          )}
        </div>
      )}
      {!failure && (
        <p className="muted">
          Found {drafts.length} {drafts.length === 1 ? 'item' : 'items'}. Check anything
          highlighted, then add them.
        </p>
      )}

      <ul className="review-list">
        {drafts.map((d, i) => (
          <DraftCard
            key={d.key}
            draft={d}
            index={i}
            categories={categories}
            problem={problems[d.key]}
            onEdit={(patch) => edit(d.key, patch)}
            onRemove={
              drafts.length > 1
                ? () => setDrafts((list) => list.filter((x) => x.key !== d.key))
                : undefined
            }
          />
        ))}
      </ul>

      <div className="chip-row">
        <button
          type="button"
          className="chip"
          onClick={() => setDrafts((list) => [...list, manualDraft(list.at(-1)?.location)])}
        >
          Add another item
        </button>
        <PhotoButtons onFile={(f) => void onFile(f)} takeLabel="Retake photo" className="chip" />
      </div>

      {signedIn && (
        <label className="check">
          <input
            type="checkbox"
            checked={keepThumbnail}
            onChange={(e) => setKeepThumbnail(e.target.checked)}
          />
          Keep a small thumbnail with {drafts.length === 1 ? 'this item' : 'these items'}
        </label>
      )}

      {saveError && (
        <p className="form-error" role="alert">
          {saveError}
        </p>
      )}
      <div className="form-actions review-actions">
        <button type="button" className="button secondary" onClick={onCancel}>
          Cancel
        </button>
        <button
          type="button"
          className="button"
          disabled={saving || drafts.length === 0}
          onClick={() => void confirm()}
        >
          {saving ? 'Saving…' : `Add ${drafts.length} ${drafts.length === 1 ? 'item' : 'items'}`}
        </button>
      </div>
    </div>
  );
}

interface CardProps {
  draft: PhotoDraft;
  index: number;
  categories: readonly string[];
  problem: DraftProblem | undefined;
  onEdit: (patch: DraftPatch) => void;
  onRemove?: () => void;
}

function DraftCard({ draft, index, categories, problem, onEdit, onRemove }: CardProps) {
  const id = useId();
  const label = draft.name.trim() || `Item ${index + 1}`;
  const today = toLocalIsoDate();
  const pastDate = draft.expiry_date && draft.expiry_date < today;

  return (
    <li className="review-card" aria-label={`Draft ${index + 1}`}>
      <div className="review-head">
        <span className="review-title">
          {label}
          {draft.brand && <span className="muted"> · {draft.brand}</span>}
        </span>
        {onRemove && (
          <button type="button" className="chip" aria-label={`Remove ${label}`} onClick={onRemove}>
            ✕
          </button>
        )}
      </div>

      <div className="item-form">
        <label className={`field${draft.flagged.name ? ' flagged' : ''}`}>
          <span>Name</span>
          <input
            value={draft.name}
            onChange={(e) => onEdit({ name: e.target.value })}
            autoComplete="off"
            aria-invalid={problem === 'name' ? true : undefined}
            aria-describedby={draft.flagged.name ? `${id}-name-hint` : undefined}
          />
        </label>
        {draft.flagged.name && (
          <small id={`${id}-name-hint`} className="flag-hint">
            {LOW_CONFIDENCE_HINT}
          </small>
        )}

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
          <label className={`field${draft.flagged.expiry_date ? ' flagged' : ''}`}>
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
              aria-describedby={`${id}-date-hint`}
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
        <small id={`${id}-date-hint`} className={draft.flagged.expiry_date ? 'flag-hint' : 'muted'}>
          {draft.flagged.expiry_date
            ? `${LOW_CONFIDENCE_HINT}${draft.expiry_text ? ` Printed: “${draft.expiry_text}”.` : ''}`
            : draft.auto_estimate && draft.expiry_date
              ? `No date found, so this is an estimate (${formatShortDate(draft.expiry_date, { estimated: true })}).`
              : draft.expiry_text
                ? `Printed: “${draft.expiry_text}”.`
                : !draft.expiry_date
                  ? 'No date. Leave it empty for things that don’t go off.'
                  : ''}
          {pastDate && ' This date has passed.'}
        </small>
      </div>

      {problem && <p className="form-error">{PROBLEM_MESSAGES[problem]}</p>}
    </li>
  );
}
