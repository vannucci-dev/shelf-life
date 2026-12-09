import { useEffect } from 'react';
import type { Repository } from '../db';
import { lookupProduct } from './lookup';
import type { BarcodeRemote } from './remote';
import { waitingName } from './reviewDraft';

/**
 * Names the items that were scanned offline and added under a stand-in name
 * ("Barcode 5 012345 678900", ReviewOffline board), once the phone is back
 * online. Only a real answer (the server, the product cache or the user's own
 * saved name) replaces the stand-in, never the stand-in itself.
 */
export async function fillWaitingNames(repo: Repository, remote: BarcodeRemote | null) {
  const items = await repo.items.listActive();
  const waiting = items.filter((i) => i.product_id && i.name === waitingName(i.product_id));
  for (const item of waiting) {
    const lookup = await lookupProduct(item.product_id!, { repo, remote, online: true });
    if (lookup.status !== 'found' || lookup.source === 'inventory') continue;
    const patch: { name: string; category?: string } = { name: lookup.details.name };
    if (!item.category && lookup.details.category) patch.category = lookup.details.category;
    await repo.items.update(item.id, patch);
  }
}

export function useWaitingNames(
  getRepo: () => Repository,
  remote: BarcodeRemote | null,
  online: boolean,
) {
  useEffect(() => {
    if (!online || !remote) return;
    fillWaitingNames(getRepo(), remote).catch((error: unknown) =>
      console.error('naming offline scans failed', error),
    );
  }, [getRepo, remote, online]);
}
