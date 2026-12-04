/**
 * The categories in our shelf-life rules (src/domain/shelf-life-rules.json). The
 * edge function can't import from src/, so the list is copied here; a test keeps
 * the two in step. The model picks one of these, so the client can estimate an
 * expiry date when none is printed (design §4.1 step 3).
 */
export const CATEGORIES = [
  'fresh_herbs',
  'leafy_greens',
  'bagged_salad',
  'berries',
  'fruit',
  'vegetables',
  'root_vegetables',
  'milk',
  'cream',
  'yoghurt',
  'soft_cheese',
  'hard_cheese',
  'butter',
  'eggs',
  'raw_meat',
  'raw_poultry',
  'mince',
  'raw_fish',
  'cooked_meat',
  'smoked_fish',
  'tofu',
  'hummus',
  'juice',
  'leftovers',
  'frozen_vegetables',
  'ice_cream',
  'bread',
  'jam',
  'pesto',
  'pasta_sauce',
  'mayonnaise',
  'condiments',
  'pickles',
  'tinned_food',
  'stock',
  'rice',
  'pasta',
  'flour',
  'cereal',
  'nuts',
  'oil',
  'ground_spices',
  'whole_spices',
  'dried_herbs',
] as const;

export type Category = (typeof CATEGORIES)[number];
