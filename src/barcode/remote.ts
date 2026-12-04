import type { SupabaseClient } from '@supabase/supabase-js';
import type { Product } from '../domain';
import { getSupabaseClient } from '../supabase/client';

/**
 * Our `GET /barcode/:code` edge function (task 11), behind a small interface so
 * the lookup chain and the review screen can be tested without a server.
 */
export type RemoteLookup =
  | { status: 'found'; product: Product }
  | { status: 'not_found' }
  | { status: 'signed_out' }
  | { status: 'error' };

export interface BarcodeRemote {
  lookup(code: string): Promise<RemoteLookup>;
}

interface ProductResponse {
  product?: {
    barcode: string;
    name: string;
    brand: string | null;
    quantity_text: string | null;
    category: string | null;
    source: Product['source'];
    fetched_at: string;
  };
}

/** The server sends nulls; the local cache stores missing fields as absent. */
function toProduct(row: NonNullable<ProductResponse['product']>): Product {
  const product: Product = {
    barcode: row.barcode,
    name: row.name,
    source: row.source,
    fetched_at: row.fetched_at,
  };
  if (row.brand) product.brand = row.brand;
  if (row.quantity_text) product.quantity_text = row.quantity_text;
  if (row.category) product.category = row.category;
  return product;
}

export function createSupabaseBarcodeRemote(client: SupabaseClient): BarcodeRemote {
  return {
    async lookup(code) {
      const { data: session } = await client.auth.getSession();
      if (!session.session) return { status: 'signed_out' };
      try {
        const { data, error } = await client.functions.invoke<ProductResponse>(
          `barcode/${encodeURIComponent(code)}`,
          { method: 'GET' },
        );
        if (error) {
          const status = (error as { context?: { status?: number } }).context?.status;
          if (status === 404) return { status: 'not_found' };
          if (status === 401) return { status: 'signed_out' };
          return { status: 'error' };
        }
        return data?.product
          ? { status: 'found', product: toProduct(data.product) }
          : { status: 'error' };
      } catch {
        return { status: 'error' };
      }
    },
  };
}

let remote: BarcodeRemote | null | undefined;

/** The app-wide barcode remote, or `null` when this build has no Supabase settings. */
export function getBarcodeRemote(): BarcodeRemote | null {
  if (remote !== undefined) return remote;
  const client = getSupabaseClient();
  remote = client ? createSupabaseBarcodeRemote(client) : null;
  return remote;
}
