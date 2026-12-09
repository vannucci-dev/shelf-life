// The text of the daily digest notification (task 15, Req 5.1). Pure, so it is
// tested directly. Lock screens show two or three lines, so the body names the
// most urgent items first and folds the rest into "+N more".
import type { PushPayload } from '../_shared/webPush.ts';
import type { DigestRecipe } from './recipe.ts';

export interface DigestItem {
  /** The item's id, for matching a cached recipe (task 17). */
  id?: string;
  name: string;
  /** Effective expiry, "YYYY-MM-DD". */
  expires: string;
  /**
   * Past its date and no longer fine to eat (design §3). False for a best-before
   * date that passed 7 days ago or less. Missing from older database versions,
   * where any past date counts as expired.
   */
  expired?: boolean;
}

const MAX_NAMES = 5;
const MAX_NAME_LENGTH = 40;
const MAX_RECIPE_LENGTH = 60;

function dayNumber(iso: string): number {
  const [y, m, d] = iso.split('-').map(Number);
  return Date.UTC(y, m - 1, d) / 86_400_000;
}

function shorten(name: string, max = MAX_NAME_LENGTH): string {
  const trimmed = name.trim().replace(/\s+/g, ' ');
  return trimmed.length > max ? `${trimmed.slice(0, max - 1)}…` : trimmed;
}

/** Design §3, as `due_digests()` marks it; any past date when the database doesn't say. */
export function isExpired(item: DigestItem, digestDate: string): boolean {
  return item.expired ?? dayNumber(item.expires) < dayNumber(digestDate);
}

type Group = 'Expired' | 'Past best before' | 'Today' | 'Tomorrow' | 'Soon';

function groupOf(item: DigestItem, today: number): Group {
  const days = dayNumber(item.expires) - today;
  if (days < 0) return item.expired === false ? 'Past best before' : 'Expired';
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  return 'Soon';
}

/**
 * One notification for a user's day. `items` are sorted by expiry (the
 * database does that) and may be a prefix of `total` items. A cached recipe
 * that uses them, if there is one, goes on the last line with its source
 * (Req 10.8, 10.9).
 */
export function digestMessage(
  items: DigestItem[],
  total: number,
  digestDate: string,
  recipe: DigestRecipe | null = null,
): PushPayload {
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
  if (recipe) {
    lines.push(
      `Idea: ${shorten(recipe.title, MAX_RECIPE_LENGTH)} (${shorten(recipe.source_name)})`,
    );
  }

  const count = Math.max(total, items.length);
  return {
    title: count === 1 ? '1 item to use soon' : `${count} items to use soon`,
    body: lines.join('\n'),
    url: '/use-soon',
    tag: 'daily-digest',
  };
}
