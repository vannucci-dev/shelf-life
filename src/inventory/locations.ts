import type { Location } from '../domain';

export const LOCATION_LABELS: Readonly<Record<Location, string>> = {
  fridge: 'Fridge',
  freezer: 'Freezer',
  pantry: 'Pantry',
  spice_rack: 'Spice rack',
};

/** Labels that fit one cell of the 5-cell location control (Inventory board). */
export const LOCATION_SHORT_LABELS: Readonly<Record<Location, string>> = {
  ...LOCATION_LABELS,
  spice_rack: 'Spices',
};

/** Options for the location chip on a scanned row (Check your items board). */
export const LOCATION_SELECT_OPTIONS: readonly { id: Location; label: string }[] = (
  Object.keys(LOCATION_SHORT_LABELS) as Location[]
).map((id) => ({ id, label: LOCATION_SHORT_LABELS[id] }));
