import { readTextOnDevice } from '../ocr/deviceOcr';
import { findExpiryDate } from '../ocr/parseDate';
import { fullDate } from '../add/addText';
import { toLocalIsoDate } from '../domain';
import { LOW_CONFIDENCE, applyReadDate, type DatedKind } from './photoDraft';
import { PrepareImageError, prepareImage, type PreparedImage } from './prepareImage';
import type { ExtractFailure, ExtractRemote, ExtractedDate, ExtractedItem } from './remote';

/**
 * Prepare a photo and send it to `/extract` in one step, with one set of
 * failure reasons the screens can explain.
 */

export type ReadFailure = ExtractFailure | 'no_backend' | 'heic_unsupported' | 'not_an_image';

export const READ_FAILURE_MESSAGES: Record<ReadFailure, string> = {
  offline: 'You’re offline, so the photo can’t be read right now.',
  signed_out: 'Sign in (Settings › Account) to read photos.',
  no_backend: 'Photo reading isn’t set up here.',
  rate_limited: 'That’s a lot of photos for one hour. Try again a bit later.',
  unreadable: 'Couldn’t make out anything in that photo.',
  timeout: 'Reading the photo took too long.',
  too_large: 'That photo is too large to send.',
  error: 'Something went wrong reading the photo.',
  heic_unsupported:
    'This browser can’t open HEIC photos. Safari on iPhone can, or choose a JPEG instead.',
  not_an_image: 'That file doesn’t look like a photo.',
};

/** Failures worth a "Try again" button: nothing about the photo itself is wrong. */
export function isRetryable(failure: ReadFailure): boolean {
  return failure === 'offline' || failure === 'timeout' || failure === 'error';
}

export async function preparePhoto(
  file: Blob,
): Promise<{ ok: true; photo: PreparedImage } | { ok: false; failure: ReadFailure }> {
  try {
    return { ok: true, photo: await prepareImage(file) };
  } catch (e) {
    const failure =
      e instanceof PrepareImageError && e.code === 'heic_unsupported'
        ? 'heic_unsupported'
        : 'not_an_image';
    return { ok: false, failure };
  }
}

export type ReadItemsResult =
  { status: 'ok'; items: ExtractedItem[] } | { status: 'failed'; failure: ReadFailure };
/** Who read a date: Tesseract on the phone (free), or Claude through `/extract`. */
export type DateSource = 'phone' | 'claude';
export type ReadDateResult =
  | { status: 'ok'; date: ExtractedDate; source: DateSource }
  | { status: 'failed'; failure: ReadFailure };

export async function readItems(
  remote: ExtractRemote | null,
  jpeg: Blob,
): Promise<ReadItemsResult> {
  if (!remote) return { status: 'failed', failure: 'no_backend' };
  const result = await remote.extract('items', jpeg);
  return result.status === 'ok'
    ? { status: 'ok', items: result.items }
    : { status: 'failed', failure: result.status };
}

const NO_DATE: ExtractedDate = {
  expiry_date: null,
  expiry_kind: 'none',
  expiry_text: null,
  confidence: 0,
};

export interface ReadDateOptions {
  /** Skip the phone and ask Claude straight away ("Try harder"). */
  claudeOnly?: boolean;
  /** Local ISO date; defaults to today. */
  today?: string;
}

/**
 * "Photo of the date": read it on the phone first, and only ask Claude when
 * the phone found no clear date (or for "Try harder"). Each Claude read costs
 * an API call; a phone read costs nothing and works offline.
 *
 * - A clear date on the phone (confidence at least LOW_CONFIDENCE) is used as is.
 * - Otherwise Claude reads the same photo. If Claude can't be reached (offline,
 *   signed out, no backend), an unsure phone date is still offered for checking.
 */
export async function readDate(
  remote: ExtractRemote | null,
  file: Blob,
  options: ReadDateOptions = {},
): Promise<ReadDateResult> {
  const prepared = await preparePhoto(file);
  if (!prepared.ok) return { status: 'failed', failure: prepared.failure };
  const jpeg = prepared.photo.blob;

  let unsure: ExtractedDate | null = null;
  if (!options.claudeOnly) {
    const text = await readTextOnDevice(jpeg);
    const found = text ? findExpiryDate(text, options.today ?? toLocalIsoDate()) : null;
    if (found && found.confidence >= LOW_CONFIDENCE) {
      return { status: 'ok', date: found, source: 'phone' };
    }
    unsure = found;
  }

  if (!remote) {
    if (options.claudeOnly) return { status: 'failed', failure: 'no_backend' };
    return { status: 'ok', date: unsure ?? NO_DATE, source: 'phone' };
  }
  const result = await remote.extract('date', jpeg);
  if (result.status === 'ok') return { status: 'ok', date: result.date, source: 'claude' };
  if (unsure) return { status: 'ok', date: unsure, source: 'phone' };
  return { status: 'failed', failure: result.status };
}

/** "Photo of front label": prepare and read the products, keeping the first. */
export async function readLabel(
  remote: ExtractRemote | null,
  file: Blob,
): Promise<{ status: 'ok'; item: ExtractedItem } | { status: 'failed'; failure: ReadFailure }> {
  if (!remote) return { status: 'failed', failure: 'no_backend' };
  const prepared = await preparePhoto(file);
  if (!prepared.ok) return { status: 'failed', failure: prepared.failure };
  const result = await readItems(remote, prepared.photo.blob);
  if (result.status !== 'ok') return result;
  const [item] = result.items;
  return item ? { status: 'ok', item } : { status: 'failed', failure: 'unreadable' };
}

export interface DateReadOutcome {
  /** The date to put in the form, or null when none was read. */
  patch: { expiry_date: string; expiry_kind: DatedKind } | null;
  message: string;
  warn: boolean;
  /** Read on the phone, so Claude could still be asked ("Try harder"). */
  byPhone: boolean;
}

/** What a date photo gave, as the form change and the line shown under it. */
export function dateReadOutcome(result: ReadDateResult): DateReadOutcome {
  if (result.status !== 'ok') {
    return {
      patch: null,
      message: READ_FAILURE_MESSAGES[result.failure],
      warn: true,
      byPhone: false,
    };
  }
  const byPhone = result.source === 'phone';
  const read = applyReadDate(result.date);
  if (!read) {
    return {
      patch: null,
      message: 'No date found in that photo. Try a closer shot.',
      warn: true,
      byPhone,
    };
  }
  const shown = result.date.expiry_text ?? fullDate(read.expiry_date);
  return {
    patch: { expiry_date: read.expiry_date, expiry_kind: read.expiry_kind },
    message: read.low
      ? 'Not sure about this date. Please check it.'
      : byPhone
        ? `Read “${shown}” on this device. Please check it.`
        : `Read “${shown}”.`,
    warn: read.low,
    byPhone,
  };
}
