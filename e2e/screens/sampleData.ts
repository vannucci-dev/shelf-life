import { USER, type FakeBackend } from '../backend/fakeBackend';

/** The canvas boards are drawn on Tuesday 8 December 2026. */
export const BOARD_DATE = new Date('2026-12-08T10:30:00');

export const ALEX = '7a2d9c41-5b6e-4f3a-9c8d-1e2f3a4b5c6d';

interface Sample {
  name: string;
  location: 'fridge' | 'freezer' | 'pantry' | 'spice_rack';
  expiry_date?: string;
  expiry_kind: 'use_by' | 'best_before' | 'estimated' | 'none';
  quantity?: number;
  /** Who added it: Alex, or me. */
  by?: 'alex' | 'me';
  /** Added on the board date at this time, for "Added today". */
  addedAt?: string;
}

/** The items the Main and Inventory boards show. */
const SAMPLES: Sample[] = [
  {
    name: 'Milk',
    location: 'fridge',
    expiry_date: '2026-12-09',
    expiry_kind: 'use_by',
    quantity: 1,
    by: 'alex',
    addedAt: '09:14',
  },
  {
    name: 'Leftover curry',
    location: 'fridge',
    expiry_date: '2026-12-10',
    expiry_kind: 'estimated',
  },
  {
    name: 'Peas',
    location: 'freezer',
    expiry_date: '2026-12-11',
    expiry_kind: 'best_before',
    quantity: 1,
  },
  { name: 'Chicken thighs', location: 'fridge', expiry_date: '2026-12-06', expiry_kind: 'use_by' },
  { name: 'Hummus', location: 'fridge', expiry_date: '2026-12-07', expiry_kind: 'use_by' },
  {
    name: 'Greek yoghurt',
    location: 'fridge',
    expiry_date: '2026-12-14',
    expiry_kind: 'use_by',
    quantity: 2,
    addedAt: '08:02',
  },
  {
    name: 'Cheddar',
    location: 'fridge',
    expiry_date: '2027-01-20',
    expiry_kind: 'best_before',
    quantity: 1,
  },
  {
    name: 'Basmati rice',
    location: 'pantry',
    expiry_date: '2027-03-01',
    expiry_kind: 'best_before',
    quantity: 1,
  },
  { name: 'Cumin', location: 'spice_rack', expiry_kind: 'none' },
];

/**
 * Puts the sample items on the fake server, as if synced from the household's
 * phones. `only` limits it to the named items (HomeOneItem has just one).
 */
export function seedSamples(backend: FakeBackend, only?: readonly string[]) {
  backend.household.members.push({
    user_id: ALEX,
    name: 'Alex',
    role: 'member',
    joined_at: '2026-12-02T09:00:00Z',
  });
  SAMPLES.forEach((s, i) => {
    if (only && !only.includes(s.name)) return;
    const at = s.addedAt ? `2026-12-08T${s.addedAt}:00` : '2026-12-01T12:00:00';
    const atIso = new Date(at).toISOString();
    const fields = ['name', 'location', 'expiry_kind', 'source', 'status'];
    if (s.expiry_date) fields.push('expiry_date', 'effective_expiry');
    if (s.quantity !== undefined) fields.push('quantity');
    backend.insertRemote('items', {
      id: `5a3e0c1d-0000-4000-8000-${String(i + 1).padStart(12, '0')}`,
      owner_id: s.by === 'alex' ? ALEX : USER.id,
      name: s.name,
      location: s.location,
      quantity: s.quantity ?? null,
      expiry_date: s.expiry_date ?? null,
      // The adding phone works this out and pushes it, so synced rows carry it.
      effective_expiry: s.expiry_date ?? null,
      expiry_kind: s.expiry_kind,
      source: 'manual',
      status: 'active',
      created_at: atIso,
      updated_at: atIso,
      deleted_at: null,
      field_updated_at: Object.fromEntries(fields.map((f) => [f, atIso])),
    });
  });
}
