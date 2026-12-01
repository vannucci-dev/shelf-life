import type { Location } from '../domain';
import { ItemListView } from './ItemListView';
import { LOCATION_LABELS } from './locations';
import { useInventory } from './useInventory';

/** The item list for one location, with add, edit, move, quantity and finish actions (Req 1.1–1.6). */
export function InventoryScreen({ location }: { location: Location }) {
  const { items, soonDays, refresh } = useInventory(location);
  const label = LOCATION_LABELS[location];
  return (
    <ItemListView
      items={items}
      soonDays={soonDays}
      refresh={refresh}
      listLabel={`${label} items`}
      addLocation={location}
      empty={
        <>
          <p>Nothing in the {label.toLowerCase()} yet.</p>
          <p className="muted">Items you add will show up here, even when you're offline.</p>
        </>
      }
    />
  );
}
