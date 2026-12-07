import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { LOCATIONS } from '../domain';
import { getSupabaseClient } from '../supabase/client';
import { blobToBase64 } from './prepareImage';

/**
 * Our `POST /extract` edge function (task 12) and the thumbnails bucket, behind
 * small interfaces so the screens can be tested without a server.
 */

export type ExtractMode = 'items' | 'date';
export type PrintedKind = 'use_by' | 'best_before' | 'none';

export interface ExtractedItem {
  name: string;
  brand: string | null;
  category: string | null;
  quantity: number | null;
  unit: string | null;
  expiry_date: string | null;
  expiry_kind: PrintedKind;
  expiry_text: string | null;
  suggested_location: (typeof LOCATIONS)[number];
  confidence: { name: number; expiry_date: number };
}

export interface ExtractedDate {
  expiry_date: string | null;
  expiry_kind: PrintedKind;
  expiry_text: string | null;
  confidence: number;
}

export type ExtractFailure =
  'signed_out' | 'offline' | 'rate_limited' | 'unreadable' | 'timeout' | 'too_large' | 'error';

export type ExtractResult<M extends ExtractMode> =
  | (M extends 'items'
      ? { status: 'ok'; items: ExtractedItem[] }
      : { status: 'ok'; date: ExtractedDate })
  | { status: ExtractFailure };

export interface ExtractRemote {
  extract(mode: 'items', jpeg: Blob): Promise<ExtractResult<'items'>>;
  extract(mode: 'date', jpeg: Blob): Promise<ExtractResult<'date'>>;
}

export interface PhotoStore {
  /** Uploads to the signed-in user's household folder; resolves to the stored path, or null when it can't. */
  upload(name: string, jpeg: Blob): Promise<string | null>;
  /** A short-lived URL for showing a stored image, or null. */
  url(path: string): Promise<string | null>;
}

// The server already validates the model's answer; this checks the wire format
// (design §4.1 step 3), so a deploy mismatch fails cleanly instead of crashing a screen.
const confidence = z.number().min(0).max(1).catch(0);
const kind = z.enum(['use_by', 'best_before', 'none']).catch('none');
const nullableString = z.string().nullable().catch(null);

const itemSchema = z.object({
  name: z.string().min(1),
  brand: nullableString,
  category: nullableString,
  quantity: z.number().positive().nullable().catch(null),
  unit: nullableString,
  expiry_date: nullableString,
  expiry_kind: kind,
  expiry_text: nullableString,
  suggested_location: z.enum(LOCATIONS).catch('pantry'),
  confidence: z.object({ name: confidence, expiry_date: confidence }),
});

const itemsResponse = z.object({ items: z.array(itemSchema) });
const dateResponse = z.object({
  date: z.object({
    expiry_date: nullableString,
    expiry_kind: kind,
    expiry_text: nullableString,
    confidence,
  }),
});

/** Longer than the server's own model budget, so its 504 normally arrives first. */
const CLIENT_TIMEOUT_MS = 30_000;

function failureFor(status: number | undefined): ExtractFailure {
  switch (status) {
    case 401:
      return 'signed_out';
    case 413:
      return 'too_large';
    case 422:
      return 'unreadable';
    case 429:
      return 'rate_limited';
    case 504:
      return 'timeout';
    default:
      return 'error';
  }
}

export function createSupabaseExtractRemote(client: SupabaseClient): ExtractRemote {
  async function extract(mode: ExtractMode, jpeg: Blob) {
    if (!navigator.onLine) return { status: 'offline' as const };
    const { data: session } = await client.auth.getSession();
    if (!session.session) return { status: 'signed_out' as const };
    try {
      const image = await blobToBase64(jpeg);
      const { data, error } = await client.functions.invoke<unknown>('extract', {
        method: 'POST',
        body: { mode, image },
        timeout: CLIENT_TIMEOUT_MS,
      });
      if (error) {
        const status = (error as { context?: { status?: number } }).context?.status;
        if (status === undefined && error.name === 'FunctionsFetchError') {
          return { status: navigator.onLine ? ('timeout' as const) : ('offline' as const) };
        }
        return { status: failureFor(status) };
      }
      if (mode === 'items') {
        const parsed = itemsResponse.safeParse(data);
        return parsed.success
          ? { status: 'ok' as const, items: parsed.data.items }
          : { status: 'error' as const };
      }
      const parsed = dateResponse.safeParse(data);
      return parsed.success
        ? { status: 'ok' as const, date: parsed.data.date }
        : { status: 'error' as const };
    } catch (e) {
      console.error('extract failed', e);
      return { status: 'error' as const };
    }
  }
  return { extract } as ExtractRemote;
}

export function createSupabasePhotoStore(client: SupabaseClient): PhotoStore {
  const bucket = () => client.storage.from('thumbnails');
  // The household id per user, so a thumbnail and its full photo share a folder.
  const folders = new Map<string, string>();

  /**
   * Photos live in `<household id>/` (task 20). If the household can't be read,
   * the user's own folder still works: the bucket allows it, and members can
   * read any file an item in their household points to.
   */
  async function folderFor(userId: string): Promise<string> {
    const known = folders.get(userId);
    if (known) return known;
    const { data, error } = await client.rpc('my_household_id');
    if (error || typeof data !== 'string' || !data) return userId;
    folders.set(userId, data);
    return data;
  }

  return {
    async upload(name, jpeg) {
      const { data: session } = await client.auth.getSession();
      const userId = session.session?.user.id;
      if (!userId || !navigator.onLine) return null;
      const path = `${await folderFor(userId)}/${name}`;
      const { error } = await bucket().upload(path, jpeg, {
        contentType: 'image/jpeg',
        upsert: true,
      });
      if (error) {
        console.warn('photo upload failed', error);
        return null;
      }
      return path;
    },
    async url(path) {
      const { data, error } = await bucket().createSignedUrl(path, 60 * 60);
      return error ? null : data.signedUrl;
    },
  };
}

let remote: ExtractRemote | null | undefined;
let store: PhotoStore | null | undefined;

/** The app-wide extract remote, or `null` when this build has no Supabase settings. */
export function getExtractRemote(): ExtractRemote | null {
  if (remote !== undefined) return remote;
  const client = getSupabaseClient();
  remote = client ? createSupabaseExtractRemote(client) : null;
  return remote;
}

/** The app-wide photo store, or `null` when this build has no Supabase settings. */
export function getPhotoStore(): PhotoStore | null {
  if (store !== undefined) return store;
  const client = getSupabaseClient();
  store = client ? createSupabasePhotoStore(client) : null;
  return store;
}
