/**
 * A best guess at the shelf-life category from what the user typed, so
 * "Add it yourself" can offer an estimate when there is no date (ManualAdd
 * board, Req 4.1). Only words that clearly name a kind of food; anything else
 * gets no guess and no estimate.
 */

/** Checked in order: the first match wins, so specific words come before general ones. */
const KEYWORDS: readonly (readonly [category: string, words: readonly string[]])[] = [
  [
    'leftovers',
    [
      'leftover',
      'leftovers',
      'curry',
      'stew',
      'chilli',
      'casserole',
      'lasagne',
      'soup',
      'risotto',
      'takeaway',
    ],
  ],
  ['bagged_salad', ['salad bag', 'bagged salad', 'salad leaves', 'rocket']],
  ['fresh_herbs', ['basil', 'coriander', 'parsley', 'mint', 'dill', 'chives']],
  ['leafy_greens', ['spinach', 'kale', 'lettuce', 'cabbage', 'chard']],
  ['berries', ['strawberries', 'raspberries', 'blueberries', 'blackberries', 'berries', 'grapes']],
  [
    'root_vegetables',
    ['potato', 'potatoes', 'onion', 'onions', 'garlic', 'sweet potato', 'parsnip', 'parsnips'],
  ],
  [
    'vegetables',
    [
      'carrot',
      'carrots',
      'broccoli',
      'cauliflower',
      'pepper',
      'peppers',
      'courgette',
      'cucumber',
      'tomato',
      'tomatoes',
      'mushroom',
      'mushrooms',
      'leek',
      'leeks',
      'celery',
      'aubergine',
      'green beans',
    ],
  ],
  [
    'fruit',
    [
      'apple',
      'apples',
      'banana',
      'bananas',
      'orange',
      'oranges',
      'pear',
      'pears',
      'lemon',
      'lemons',
      'lime',
      'limes',
      'mango',
      'kiwi',
      'melon',
      'plums',
    ],
  ],
  ['ice_cream', ['ice cream']],
  ['frozen_vegetables', ['frozen peas', 'frozen veg', 'peas']],
  ['raw_poultry', ['chicken', 'turkey', 'duck']],
  ['mince', ['mince']],
  ['cooked_meat', ['ham', 'salami', 'chorizo', 'cooked chicken', 'pastrami']],
  ['raw_meat', ['beef', 'pork', 'lamb', 'steak', 'sausages', 'bacon']],
  ['smoked_fish', ['smoked salmon', 'smoked mackerel', 'kippers']],
  ['raw_fish', ['salmon', 'cod', 'haddock', 'fish', 'prawns', 'tuna steak']],
  ['milk', ['milk']],
  ['cream', ['cream', 'creme fraiche', 'crème fraîche']],
  ['yoghurt', ['yoghurt', 'yogurt']],
  [
    'soft_cheese',
    [
      'mozzarella',
      'brie',
      'feta',
      'ricotta',
      'cream cheese',
      'mascarpone',
      'halloumi',
      'camembert',
    ],
  ],
  ['hard_cheese', ['cheddar', 'parmesan', 'cheese', 'gruyere', 'pecorino']],
  ['butter', ['butter']],
  ['eggs', ['egg', 'eggs']],
  ['hummus', ['hummus', 'houmous']],
  ['tofu', ['tofu']],
  ['pesto', ['pesto']],
  ['bread', ['bread', 'loaf', 'baguette', 'rolls', 'bagels', 'wraps', 'pitta']],
  ['juice', ['juice']],
];

function normalise(text: string): string {
  return ` ${text
    .toLowerCase()
    .replace(/[^a-zà-ÿ]+/g, ' ')
    .trim()} `;
}

export function guessCategory(name: string): string | undefined {
  const text = normalise(name);
  if (text.trim() === '') return undefined;
  for (const [category, words] of KEYWORDS) {
    if (words.some((w) => text.includes(` ${w} `))) return category;
  }
  return undefined;
}
