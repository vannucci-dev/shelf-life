import type { Repository } from '../db';
import type { Item, Location, Product, UserProductOverride } from '../domain';
import type { BarcodeRemote } from './remote';

/**
 * Resolves a scanned code to product details (task 11, Req 9.1, 9.3, 9.5,
 * design §4.2). Order: the local product cache, then the user's own override,
 * then our server (which asks Open Food Facts). The first two are on the
 * device, so codes scanned before resolve offline.
 */

/** What a lookup knows about a product, before the user edits it. */
export interface ProductDetails {
  name: string;
  brand?: string;
  quantity_text?: string;
  category?: string;
  /** From the user's override or an earlier item: where they keep it. */
  location?: Location;
}

export type LookupResult =
  | {
      status: 'found';
      /** Where the name came from, for the label under the draft. */
      source: 'cache' | 'override' | 'server' | 'inventory';
      details: ProductDetails;
    }
  | {
      status: 'not_found';
    }
  | {
      /** No answer right now; the user can still type it in. */
      status: 'unavailable';
      reason: 'offline' | 'signed_out' | 'no_backend' | 'error';
    };

export interface LookupDeps {
  repo: Repository;
  /** `null` when this build has no backend. */
  remote: BarcodeRemote | null;
  online: boolean;
}

function fromProduct(product: Product): ProductDetails {
  const details: ProductDetails = { name: product.name };
  if (product.brand) details.brand = product.brand;
  if (product.quantity_text) details.quantity_text = product.quantity_text;
  if (product.category) details.category = product.category;
  return details;
}

/** The user's corrections win over the shared product data. */
function withOverride(
  details: ProductDetails | undefined,
  override: UserProductOverride | undefined,
): ProductDetails | undefined {
  if (!override) return details;
  const name = override.name ?? details?.name;
  if (!name) return undefined;
  const merged: ProductDetails = { ...details, name };
  if (override.category) merged.category = override.category;
  if (override.default_location) merged.location = override.default_location;
  return merged;
}

/** An earlier item from this barcode, used when nothing else answers (Req 9.5). */
function fromItem(item: Item): ProductDetails {
  const details: ProductDetails = { name: item.name, location: item.location };
  if (item.category) details.category = item.category;
  return details;
}

export async function lookupProduct(
  code: string,
  { repo, remote, online }: LookupDeps,
): Promise<LookupResult> {
  const [cached, override] = await Promise.all([repo.products.get(code), repo.overrides.get(code)]);

  const local = withOverride(cached && fromProduct(cached), override);
  if (local)
    return { status: 'found', source: override?.name ? 'override' : 'cache', details: local };

  let fallback: LookupResult;
  if (!remote) fallback = { status: 'unavailable', reason: 'no_backend' };
  else if (!online) fallback = { status: 'unavailable', reason: 'offline' };
  else {
    const answer = await remote.lookup(code);
    if (answer.status === 'found') {
      await repo.products.cache(answer.product);
      return {
        status: 'found',
        source: 'server',
        details: withOverride(fromProduct(answer.product), override)!,
      };
    }
    fallback =
      answer.status === 'not_found'
        ? { status: 'not_found' }
        : { status: 'unavailable', reason: answer.status };
  }

  const [earlier] = await repo.items.listByProduct(code);
  if (earlier) {
    return {
      status: 'found',
      source: 'inventory',
      details: withOverride(fromItem(earlier), override)!,
    };
  }
  return fallback;
}
