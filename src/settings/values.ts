import type { Settings } from '../domain';
import { DIETARY_OPTIONS } from './options';

/** "Daily at 8:00" or "Off". */
export function reminderValue(settings: Settings): string {
  if (!settings.notifications_enabled) return 'Off';
  return `Daily at ${settings.digest_time.replace(/^0(\d)/, '$1')}`;
}

/** "Today only", "1 day", "3 days". */
export function soonValue(days: number): string {
  if (days === 0) return 'Today only';
  return `${days} ${days === 1 ? 'day' : 'days'}`;
}

export function dietValue(dietary: readonly string[]): string {
  const labels = DIETARY_OPTIONS.filter((o) => dietary.includes(o.id)).map((o) => o.label);
  if (labels.length === 0) return 'None set';
  if (labels.length <= 2) return labels.join(', ');
  return `${labels.length} set`;
}
