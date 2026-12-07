// The text of the daily digest notification (task 15, Req 5.1). Pure, so it is
// tested directly. Lock screens show two or three lines, so the body names the
// most urgent items first and folds the rest into "+N more".
import type { PushPayload } from '../_shared/webPush.ts';

export interface DigestItem {
  name: string;
  /** Effective expiry, "YYYY-MM-DD". */
  expires: string;
}

const MAX_NAMES = 5;
const MAX_NAME_LENGTH = 40;

function dayNumber(iso: string): number {
  const [y, m, d] = iso.split('-').map(Number);
  return Date.UTC(y, m - 1, d) / 86_400_000;
}

function shorten(name: string): string {
  const trimmed = name.trim().replace(/\s+/g, ' ');
  return trimmed.length > MAX_NAME_LENGTH ? `${trimmed.slice(0, MAX_NAME_LENGTH - 1)}…` : trimmed;
}

type Group = 'Expired' | 'Today' | 'Tomorrow' | 'Soon';

function groupOf(item: DigestItem, today: number): Group {
  const days = dayNumber(item.expires) - today;
  if (days < 0) return 'Expired';
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  return 'Soon';
}

/**
 * One notification for a user's day. `items` are sorted by expiry (the
 * database does that) and may be a prefix of `total` items.
 */
export function digestMessage(items: DigestItem[], total: number, digestDate: string): PushPayload {
  const today = dayNumber(digestDate);
  const shown = items.slice(0, MAX_NAMES);
  const groups = new Map<Group, string[]>();
  for (const item of shown) {
    const group = groupOf(item, today);
    groups.set(group, [...(groups.get(group) ?? []), shorten(item.name)]);
  }
  const lines = [...groups].map(([group, names]) => `${group}: ${names.join(', ')}`);
  const more = Math.max(total, items.length) - shown.length;
  if (more > 0) lines.push(`+${more} more`);

  const count = Math.max(total, items.length);
  return {
    title: count === 1 ? '1 item to use soon' : `${count} items to use soon`,
    body: lines.join('\n'),
    url: '/use-soon',
    tag: 'daily-digest',
  };
}
