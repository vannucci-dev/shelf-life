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
export type ReadDateResult =
  { status: 'ok'; date: ExtractedDate } | { status: 'failed'; failure: ReadFailure };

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

/** "Photo of date": prepare and read only the printed date. */
export async function readDate(remote: ExtractRemote | null, file: Blob): Promise<ReadDateResult> {
  if (!remote) return { status: 'failed', failure: 'no_backend' };
  const prepared = await preparePhoto(file);
  if (!prepared.ok) return { status: 'failed', failure: prepared.failure };
  const result = await remote.extract('date', prepared.photo.blob);
  return result.status === 'ok'
    ? { status: 'ok', date: result.date }
    : { status: 'failed', failure: result.status };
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
