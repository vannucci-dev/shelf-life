/** Choices for the dietary placeholder. Recipes (task 16) will read them (Req 10.4). */
export const DIETARY_OPTIONS = [
  { id: 'vegetarian', label: 'Vegetarian' },
  { id: 'vegan', label: 'Vegan' },
  { id: 'gluten_free', label: 'Gluten-free' },
  { id: 'dairy_free', label: 'Dairy-free' },
  { id: 'nut_free', label: 'Nut-free' },
] as const;

export const MAX_SOON_DAYS = 30;
