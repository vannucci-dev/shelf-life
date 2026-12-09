import { expect, test, type Page } from '@playwright/test';
import type { CompactItem } from '../../src/recipes/compactInventory';
import { fakeBackend } from './fakeBackend';
import { addManually } from '../nav';

test.use({ serviceWorkers: 'block' });

async function addItem(page: Page, name: string, quantity?: string) {
  // No quantity unless given, as some things are hard to count.
  await addManually(page, { name, quantity: quantity ?? '' });
  await expect(page.locator('.inventory-row', { hasText: name })).toBeVisible();
}

// Req 10: Recipes suggests a published recipe (found by the recipes function,
// faked here) that uses what's in the inventory and links to its source.
// "Cooked it" then takes the ingredients out, and the change syncs.
test('a suggested recipe links to its source, and "Cooked it" updates the inventory', async ({
  page,
}) => {
  const backend = await fakeBackend(page, {
    functions: {
      recipes: (call) => {
        const { items, cache_only } = call.body as { items: CompactItem[]; cache_only?: boolean };
        // Opening Recipes only asks the cache: a miss here, so the user presses Search.
        if (cache_only) return { json: { recipes: null, cached: false } };
        const id = (name: string) => items.find((i) => i.name === name)?.id ?? null;
        return {
          json: {
            cached: false,
            recipes: [
              {
                id: 'r1',
                title: 'Chickpea and spinach stew',
                source_url: 'https://example.com/recipes/chickpea-spinach-stew',
                source_name: 'Example Kitchen',
                summary: 'A quick one-pot stew.',
                minutes: 25,
                servings: 2,
                tags: ['vegan'],
                ingredients: [
                  {
                    name: 'chickpeas',
                    quantity: '1',
                    item_id: id('Chickpeas'),
                    status: 'have',
                    expiring: false,
                  },
                  {
                    name: 'spinach',
                    quantity: null,
                    item_id: id('Spinach'),
                    status: 'have',
                    expiring: false,
                  },
                  {
                    name: 'olive oil',
                    quantity: null,
                    item_id: null,
                    status: 'staple',
                    expiring: false,
                  },
                  {
                    name: 'lemon',
                    quantity: '1',
                    item_id: null,
                    status: 'missing',
                    expiring: false,
                  },
                ],
                uses_items: [id('Chickpeas'), id('Spinach')],
                missing: ['lemon'],
                expiring_items: [],
                uses_expiring_count: 0,
                source: 'url',
              },
            ],
          },
        };
      },
    },
  });

  await page.goto('/inventory');
  await addItem(page, 'Chickpeas', '2');
  await addItem(page, 'Spinach');

  await page.getByRole('link', { name: 'Recipes' }).click();
  const list = page.getByRole('group', { name: 'Search with these' });
  await expect(list.getByRole('checkbox', { name: /Chickpeas/ })).toBeChecked();
  await expect(list.getByRole('checkbox', { name: /Spinach/ })).toBeChecked();
  expect(backend.calls.map((c) => (c.body as { cache_only?: boolean }).cache_only)).toEqual([true]);
  await page.getByRole('button', { name: 'Search recipes' }).click();

  const card = page.getByRole('listitem', { name: 'Chickpea and spinach stew' });
  await expect(card).toBeVisible();
  await expect(card).toContainText('25 min · serves 2');
  await expect(card).toContainText('You have 3 of 4');
  await expect(card.getByRole('link', { name: 'Open on Example Kitchen' })).toHaveAttribute(
    'href',
    'https://example.com/recipes/chickpea-spinach-stew',
  );
  await card.getByRole('button', { name: 'Ingredients (4)' }).click();
  await expect(card.getByRole('list', { name: 'Missing' })).toContainText('Lemon 1');

  // The inventory went to the function in its compact form.
  const sent = (backend.calls[1]!.body as { items: CompactItem[] }).items;
  expect(sent.map((i) => [i.name, i.quantity]).sort()).toEqual([
    ['Chickpeas', 2],
    ['Spinach', null],
  ]);

  await card.getByRole('button', { name: 'Save Chickpea and spinach stew' }).click();
  await expect(page.getByRole('tab', { name: 'Saved (1)' })).toBeVisible();

  await card.getByRole('button', { name: 'Cooked Chickpea and spinach stew' }).click();
  const sheet = page.getByRole('dialog', { name: 'Cooked it? Nice.' });
  await expect(sheet.getByRole('spinbutton', { name: 'Chickpeas left' })).toHaveValue('1');
  await sheet
    .getByRole('group', { name: 'How much Spinach' })
    .getByRole('button', { name: 'Used all' })
    .click();
  await sheet.getByRole('button', { name: 'Update 2 items' }).click();
  await expect(page.getByText('2 items updated')).toBeVisible();

  await page.getByRole('link', { name: 'Inventory' }).click();
  await expect(page.locator('.inventory-row', { hasText: 'Chickpeas' })).toContainText('1');
  await expect(page.locator('.inventory-row', { hasText: 'Spinach' })).toHaveCount(0);

  // Like any edit, the changes reach the server at the next sync.
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect
    .poll(() =>
      Object.fromEntries(backend.rows('items').map((r) => [r.name, [r.quantity, r.status]])),
    )
    .toEqual({ Chickpeas: [1, 'active'], Spinach: [null, 'consumed'] });
  await expect
    .poll(() => backend.rows('saved_recipes').map((r) => r.title))
    .toEqual(['Chickpea and spinach stew']);
});
