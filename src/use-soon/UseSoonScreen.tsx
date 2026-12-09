import { toLocalIsoDate } from '../domain';
import { ItemListView } from '../inventory/ItemListView';
import { Card } from '../ui';
import { useSoonItems } from './useSoonItems';

function soonWindow(days: number): string {
  if (days === 0) return 'today';
  return `in the next ${days} ${days === 1 ? 'day' : 'days'}`;
}

/**
 * Expiring and expired items across all locations, soonest first (Req 3.2).
 * Push notifications open this view (Req 5.3). Estimated dates show "~" (Req 4.2),
 * and the edit sheet lets the user override an estimate (Req 4.3).
 */
export function UseSoonScreen() {
  const { items, soonDays, refresh } = useSoonItems(toLocalIsoDate());
  return (
    <Card title="Use soon" titleId="use-soon-title" className="card-list">
      <ItemListView
        items={items}
        soonDays={soonDays}
        refresh={refresh}
        listLabel="Use soon items"
        showLocation
        empty={
          <>
            <p>Nothing to use up right now.</p>
            <p className="muted">
              Items expiring {soonWindow(soonDays)}, or already past their date, show up here.
            </p>
          </>
        }
      />
    </Card>
  );
}
