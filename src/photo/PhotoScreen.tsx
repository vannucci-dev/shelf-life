import { useEffect, useRef, useState } from 'react';
import { ManualAddForm } from '../add/ManualAddForm';
import { dateRowLabel, fullDate } from '../add/addText';
import { DateChoicePicker, LocationPicker, SelectButton, type DateChoice } from '../add/fields';
import { useAuthService, useAuthState } from '../auth/authContext';
import type { NewItem } from '../db';
import {
  SHELF_LIFE_RULES,
  estimateExpiry,
  toLocalIsoDate,
  unitOptions,
  type ShelfLifeRule,
} from '../domain';
import { LOCATION_LABELS } from '../inventory/locations';
import { useRepository } from '../inventory/repositoryContext';
import { BottomSheet, CameraIcon, CloseIcon, PencilIcon, ScreenHeader, WarningIcon } from '../ui';
import { PhotoButtons } from './PhotoButtons';
import {
  draftFromExtracted,
  editDraft,
  toNewItem,
  validateDraft,
  type DraftPatch,
  type DraftProblem,
  type PhotoDraft,
} from './photoDraft';
import { makeThumbnail, type PreparedImage } from './prepareImage';
import {
  READ_FAILURE_MESSAGES,
  dateReadOutcome,
  isRetryable,
  preparePhoto,
  readDate,
  readItems,
  type ReadFailure,
} from './readPhoto';
import type { ExtractRemote, PhotoStore } from './remote';

const PROBLEM_MESSAGES: Record<DraftProblem, string> = {
  name: 'Give it a name.',
  quantity: 'Quantity must be zero or more.',
};

interface Photo extends PreparedImage {
  url: string;
}

type Stage =
  | { stage: 'pick'; error?: ReadFailure }
  | { stage: 'preparing' }
  | { stage: 'reading'; photo: Photo }
  | { stage: 'review'; photo: Photo; drafts: PhotoDraft[] }
  | { stage: 'failed'; photo: Photo; failure: ReadFailure | 'nothing_found' }
  | { stage: 'manual'; photo: Photo };

type Field = 'name' | 'quantity' | 'date';

interface Props {
  /** `null` when this build has no backend. */
  remote: ExtractRemote | null;
  /** Where kept photos go; `null` when this build has no backend. */
  store: PhotoStore | null;
  /** Called after the items are saved, with how many went in. */
  onDone: (added: number) => void;
  onClose: () => void;
  rules?: readonly ShelfLifeRule[];
}

/**
 * Add items from a photo (PhotoReview, PhotoEstimated and PhotoFailed boards,
 * Req 2): take or pick a photo, read it with `/extract`, check what was read,
 * then add. Fields that were hard to read are marked Check, an estimated date
 * says so, and a photo that can't be read falls back to Add it yourself with
 * the photo kept (Req 2.5). Nothing is saved until the user confirms (Req 2.2).
 */
export function PhotoScreen({ remote, store, onDone, onClose, rules = SHELF_LIFE_RULES }: Props) {
  const repo = useRepository();
  const auth = useAuthState(useAuthService());
  const [state, setState] = useState<Stage>({ stage: 'pick' });
  const [problems, setProblems] = useState<Record<string, DraftProblem>>({});
  const [keepPhotos, setKeepPhotos] = useState(false);
  /** A small thumbnail with the items: on with "Keep original photos", or asked for here (Req 8.2). */
  const [keepThumbnail, setKeepThumbnail] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ key: string; field: Field } | null>(null);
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
        stage: 'failed',
        photo,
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

  const signedIn = auth.status === 'signed_in' && !!store;

  /**
   * Uploads a thumbnail when asked for, and the full photo as sent for reading
   * when "Keep original photos" is on (Req 8.2). Signed out, nothing is kept.
   */
  async function keepPhoto(photo: Photo, thumbnail: boolean): Promise<string | undefined> {
    if (!signedIn || !thumbnail) return undefined;
    const name = crypto.randomUUID();
    const thumb = await makeThumbnail(photo.blob);
    const path = (await store!.upload(`${name}-thumb.jpg`, thumb.blob)) ?? undefined;
    if (path && keepPhotos) await store!.upload(`${name}.jpg`, photo.blob);
    return path;
  }

  const photoButtons = (takeLabel: string, className: string) => (
    <PhotoButtons
      onFile={(f) => void onFile(f)}
      disabled={state.stage === 'preparing'}
      takeLabel={takeLabel}
      className={className}
    />
  );

  const thumb = (photo: Photo) => (
    <img
      className="photo-thumb"
      src={photo.url}
      alt="Your photo"
      data-width={photo.width}
      data-height={photo.height}
    />
  );

  if (state.stage === 'pick' || state.stage === 'preparing') {
    return (
      <>
        <ScreenHeader id="photo-heading" title="Use a photo" onClose={onClose} />
        <div className="photo-card">
          <span className="photo-card-icon" aria-hidden="true">
            <CameraIcon />
          </span>
          <h2>Photograph the label</h2>
          <p>
            One product, a few together, or a whole shelf. We read the names and dates, and you
            check them before anything is added.
          </p>
          {state.stage === 'pick' && state.error && (
            <p className="form-error" role="alert">
              {READ_FAILURE_MESSAGES[state.error]}
            </p>
          )}
          <div className="stack-actions">
            <PhotoButtons
              onFile={(f) => void onFile(f)}
              disabled={state.stage === 'preparing'}
              chooseLabel="Choose photo"
              className="button block"
            />
          </div>
          {state.stage === 'preparing' && (
            <p className="muted" role="status">
              Getting the photo ready…
            </p>
          )}
        </div>
      </>
    );
  }

  if (state.stage === 'reading') {
    const { photo } = state;
    return (
      <>
        <ScreenHeader id="photo-heading" title="Use a photo" onClose={onClose} />
        <div className="photo-card" aria-busy="true">
          <img
            className="photo-preview"
            src={photo.url}
            alt="Your photo"
            data-width={photo.width}
            data-height={photo.height}
          />
          <p className="review-status" role="status">
            <span className="spinner" aria-hidden="true" />
            Reading the photo…
          </p>
          <button
            type="button"
            className="button secondary block"
            onClick={() => {
              attempt.current++;
              setState({ stage: 'manual', photo });
            }}
          >
            Add it yourself instead
          </button>
        </div>
      </>
    );
  }

  if (state.stage === 'manual') {
    const { photo } = state;
    return (
      <>
        <ScreenHeader id="photo-heading" title="Add it yourself" onClose={onClose} />
        <ManualAddForm
          defaultLocation="fridge"
          source="photo"
          rules={rules}
          lead={
            <div className="photo-lead">
              {thumb(photo)}
              <span className="photo-lead-text">
                <span className="photo-lead-title">
                  {signedIn ? 'We’ll keep this photo' : 'Your photo'}
                </span>
                <span className="photo-lead-sub">
                  {signedIn
                    ? 'A small copy is saved with the item so you can see what it was.'
                    : 'Sign in to keep photos with your items.'}
                </span>
              </span>
            </div>
          }
          onSubmit={async (item: NewItem) => {
            const path = await keepPhoto(photo, true);
            await repo.items.create(path ? { ...item, thumbnail_path: path } : item);
            onDone(1);
          }}
        />
      </>
    );
  }

  if (state.stage === 'failed') {
    const { photo, failure } = state;
    const retryable = failure !== 'nothing_found' && isRetryable(failure);
    return (
      <>
        <ScreenHeader id="photo-heading" title="Use a photo" onClose={onClose} />
        <div className="photo-card" role="alert">
          <div className="photo-failed-head">
            {thumb(photo)}
            <span className="problem-icon soon" aria-hidden="true">
              <WarningIcon />
            </span>
          </div>
          <h2>
            {failure === 'nothing_found'
              ? 'We couldn’t find any food'
              : 'We couldn’t read this one'}
          </h2>
          <p>
            {failure === 'nothing_found'
              ? 'No food products showed up in that photo.'
              : failure === 'unreadable'
                ? 'The label was too blurry or too dark.'
                : READ_FAILURE_MESSAGES[failure]}{' '}
            You can add it yourself and we’ll keep the photo with the item.
          </p>
          <div className="stack-actions">
            <button
              type="button"
              className="button block"
              onClick={() => setState({ stage: 'manual', photo })}
            >
              Add it yourself
            </button>
            {retryable && (
              <button
                type="button"
                className="button secondary block"
                onClick={() => void read(photo)}
              >
                Try again
              </button>
            )}
            {photoButtons('Try another photo', 'button secondary block')}
          </div>
        </div>
      </>
    );
  }

  const { photo, drafts } = state;
  const estimated = drafts.some((d) => d.auto_estimate && d.expiry_date);
  const flagged = drafts.some((d) => d.flagged.name || d.flagged.expiry_date);
  const lead =
    estimated && !flagged
      ? {
          title: drafts.length === 1 ? 'No date on the label' : 'Some labels had no date',
          sub: 'We estimated one from the kind of food. Change it if you know better.',
        }
      : {
          title: drafts.length === 1 ? 'Here’s what we read' : `We found ${drafts.length} items`,
          sub: 'Tap anything that’s wrong. Fields marked Check were hard to read.',
        };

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
      const path = await keepPhoto(photo, keepThumbnail);
      for (const d of drafts) await repo.items.create(toNewItem(d, path));
      onDone(drafts.length);
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'Could not add the items.');
      setSaving(false);
    }
  }

  const editingDraft = drafts.find((d) => d.key === editing?.key);
  const single = drafts.length === 1 ? drafts[0]! : null;

  return (
    <>
      <ScreenHeader id="photo-heading" title="Check the photo" onClose={onClose} />
      <div className="photo-review">
        <div className="photo-lead">
          {thumb(photo)}
          <span className="photo-lead-text">
            <span className="photo-lead-title">{lead.title}</span>
            <span className="photo-lead-sub">{lead.sub}</span>
          </span>
        </div>

        {drafts.map((d, i) => (
          <section
            key={d.key}
            className="photo-draft"
            aria-label={drafts.length === 1 ? 'What we read' : `Item ${i + 1}`}
          >
            {drafts.length > 1 && (
              <div className="photo-draft-head">
                <h2>Item {i + 1}</h2>
                <button
                  type="button"
                  className="review-remove"
                  aria-label={`Remove ${d.name || `item ${i + 1}`}`}
                  onClick={() => setDrafts((list) => list.filter((x) => x.key !== d.key))}
                >
                  <CloseIcon size={16} />
                </button>
              </div>
            )}
            <div className="field-rows">
              <FieldRow
                label="Name"
                value={d.name || 'Add a name'}
                check={d.flagged.name}
                onClick={() => setEditing({ key: d.key, field: 'name' })}
              />
              <FieldRow
                label="Quantity"
                value={[d.quantity, d.unit].filter(Boolean).join(' ') || 'Not set'}
                onClick={() => setEditing({ key: d.key, field: 'quantity' })}
              />
              <FieldRow
                label={d.expiry_date ? dateRowLabel(d.expiry_kind) : 'Date'}
                value={
                  d.expiry_date ? fullDate(d.expiry_date, d.expiry_kind === 'estimated') : 'No date'
                }
                check={d.flagged.expiry_date}
                estimated={d.auto_estimate && !!d.expiry_date}
                onClick={() => setEditing({ key: d.key, field: 'date' })}
              />
            </div>
            <LocationPicker value={d.location} onChange={(location) => edit(d.key, { location })} />
            {problems[d.key] && <p className="form-error">{PROBLEM_MESSAGES[problems[d.key]!]}</p>}
          </section>
        ))}

        {signedIn && (
          <label className="check photo-keep">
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
      </div>

      <div className="action-bar">
        {photoButtons('Retake', 'button secondary')}
        <button
          type="button"
          className="button grow"
          disabled={saving || drafts.length === 0}
          onClick={() => void confirm()}
        >
          {saving
            ? 'Adding…'
            : single
              ? `Add to ${LOCATION_LABELS[single.location]}`
              : `Add ${drafts.length} items`}
        </button>
      </div>

      {editingDraft && editing && (
        <FieldSheet
          draft={editingDraft}
          field={editing.field}
          rules={rules}
          today={today}
          remote={remote}
          onSave={(patch) => {
            edit(editingDraft.key, patch);
            setEditing(null);
          }}
          onClose={() => setEditing(null)}
        />
      )}
    </>
  );
}

function FieldRow({
  label,
  value,
  check = false,
  estimated = false,
  onClick,
}: {
  label: string;
  value: string;
  check?: boolean;
  estimated?: boolean;
  onClick: () => void;
}) {
  const chip = check ? 'Check' : estimated ? 'Estimated' : null;
  return (
    <button
      type="button"
      className="field-row-button"
      aria-label={`${label} ${value}${chip ? `, ${chip}` : ''}, change`}
      onClick={onClick}
    >
      <span className="field-row-text">
        <span className="field-row-label">{label}</span>
        <span className="field-row-value">{value}</span>
      </span>
      <span className="field-row-aside">
        {chip && <span className="status-chip chip-soon">{chip}</span>}
        <PencilIcon size={18} />
      </span>
    </button>
  );
}

const FIELD_TITLES: Record<Field, string> = {
  name: 'Name',
  quantity: 'Quantity',
  date: 'Date',
};

function FieldSheet({
  draft,
  field,
  rules,
  today,
  remote,
  onSave,
  onClose,
}: {
  draft: PhotoDraft;
  field: Field;
  rules: readonly ShelfLifeRule[];
  today: string;
  remote: ExtractRemote | null;
  onSave: (patch: DraftPatch) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(draft.name);
  const [quantity, setQuantity] = useState(draft.quantity);
  const [unit, setUnit] = useState(draft.unit);
  const [choice, setChoice] = useState<DateChoice>(
    !draft.expiry_date ? 'none' : draft.expiry_kind === 'use_by' ? 'use_by' : 'best_before',
  );
  const [date, setDate] = useState(draft.expiry_kind === 'estimated' ? '' : draft.expiry_date);
  const estimate = estimateExpiry(rules, draft.category || undefined, draft.location, today);
  const [datePhoto, setDatePhoto] = useState<{
    busy: boolean;
    message?: string;
    warn?: boolean;
    tryHarder?: boolean;
  }>({ busy: false });
  const lastDatePhoto = useRef<File | null>(null);

  // A close-up of just the date, read on the phone first (Claude only if that fails).
  async function photoOfDate(file: File, claudeOnly = false) {
    lastDatePhoto.current = file;
    setDatePhoto({ busy: true });
    const outcome = dateReadOutcome(await readDate(remote, file, { claudeOnly, today }));
    if (outcome.patch) {
      setChoice(outcome.patch.expiry_kind === 'use_by' ? 'use_by' : 'best_before');
      setDate(outcome.patch.expiry_date);
    }
    setDatePhoto({
      busy: false,
      message: outcome.message,
      warn: outcome.warn,
      tryHarder: outcome.byPhone && !!remote,
    });
  }

  function save() {
    if (field === 'name') onSave({ name: name.trim() });
    else if (field === 'quantity') onSave({ quantity, unit: unit.trim() });
    else if (choice === 'none')
      onSave(
        estimate
          ? { expiry_date: estimate, expiry_kind: 'estimated' }
          : { expiry_date: '', expiry_kind: 'best_before' },
      );
    else onSave({ expiry_date: date, expiry_kind: choice });
  }

  return (
    <BottomSheet title={FIELD_TITLES[field]} onClose={onClose} closeButton>
      <form
        className="sheet-form"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        {field === 'name' && (
          <>
            <input
              className="text-input"
              aria-label="Name"
              value={name}
              autoFocus
              autoComplete="off"
              onChange={(e) => setName(e.target.value)}
            />
            {draft.flagged.name && (
              <p className="flag-hint">Not sure about this one. Please check it.</p>
            )}
          </>
        )}
        {field === 'quantity' && (
          <div className="field-pair">
            <input
              className="text-input"
              aria-label="Quantity"
              inputMode="decimal"
              value={quantity}
              autoFocus
              onChange={(e) => setQuantity(e.target.value)}
            />
            <SelectButton
              label="Unit"
              value={unit}
              options={unitOptions(unit)}
              onChange={setUnit}
            />
          </div>
        )}
        {field === 'date' && (
          <>
            <DateChoicePicker value={choice} onChange={setChoice} />
            {choice !== 'none' ? (
              <input
                type="date"
                className="text-input"
                aria-label={choice === 'use_by' ? 'Use by date' : 'Best before date'}
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
            ) : (
              <p className="review-hint">
                {estimate
                  ? `We’ll estimate it: good until ${fullDate(estimate, true)}.`
                  : 'No date, and no reminders for this one.'}
              </p>
            )}
            {draft.flagged.expiry_date && draft.expiry_text && !datePhoto.message && (
              <p className="flag-hint">Printed: “{draft.expiry_text}”. Please check it.</p>
            )}
            <div className="review-row-buttons">
              <PhotoButtons
                onFile={(f) => void photoOfDate(f)}
                disabled={datePhoto.busy}
                takeLabel={datePhoto.busy ? 'Reading…' : 'Photo of the date'}
                className="mini-button"
              />
              {datePhoto.tryHarder && !datePhoto.busy && (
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
            {datePhoto.message && (
              <p className={datePhoto.warn ? 'flag-hint' : 'review-hint'} role="status">
                {datePhoto.message}
              </p>
            )}
          </>
        )}
        <button
          type="submit"
          className="button block"
          disabled={
            (field === 'date' && choice !== 'none' && !date) || (field === 'name' && !name.trim())
          }
        >
          Done
        </button>
      </form>
    </BottomSheet>
  );
}
