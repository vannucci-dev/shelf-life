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
