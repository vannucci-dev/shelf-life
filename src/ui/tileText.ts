import { daysBetween, type IsoDate } from '../domain';

const SHORT_MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

export type TileTone = 'neutral' | 'soon' | 'expired';

export interface TileText {
  big: string | null;
  small: string;
}

/** Past this many days a tile shows the month and year instead of a count. */
const MONTH_AFTER_DAYS = 60;

/**
 * What the 44 px tile says for a date (design §11.2): "1 / day", "6 / days",
 * "Today", "Mar / 2027", or "Expired" once the date has passed.
 * With no date it shows a dash.
 */
export function tileText(date: IsoDate | null | undefined, today: IsoDate): TileText {
  if (!date) return { big: '–', small: '' };
  const days = daysBetween(today, date);
  if (days < 0) return { big: null, small: 'Expired' };
  if (days === 0) return { big: null, small: 'Today' };
  if (days <= MONTH_AFTER_DAYS) return { big: String(days), small: days === 1 ? 'day' : 'days' };
  const [y, m] = date.split('-').map(Number) as [number, number];
  return { big: SHORT_MONTHS[m - 1]!, small: String(y) };
}

/** The amber tile for a best-before date in its 7-day grace (design §3). */
export const PAST_TILE: TileText = { big: null, small: 'Past' };
