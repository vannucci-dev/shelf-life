import { expect, test } from '@playwright/test';
import { bigPhoto } from '../testPhoto';
import { fakeBackend, HOUSEHOLD_ID } from './fakeBackend';
import { openPhoto } from '../nav';

test.use({ serviceWorkers: 'block' });

// Req 2: a photo of several items is read by the extract function (Claude
// behind it, faked here). Unsure fields are highlighted, the user fixes them,
// and the items are added with a thumbnail.
test('a photo is read into drafts, a doubtful one is fixed, and both are added', async ({
  page,
}) => {
  const backend = await fakeBackend(page, {
    functions: {
      extract: () => ({
        json: {
          items: [
            {
              name: 'Greek yoghurt',
              brand: null,
              category: 'yoghurt',
              quantity: 1,
              unit: null,
              expiry_date: '2099-02-03',
              expiry_kind: 'use_by',
              expiry_text: 'USE BY 03 FEB',
              suggested_location: 'fridge',
              confidence: { name: 0.96, expiry_date: 0.9 },
            },
            {
              name: 'Chedar',
              brand: null,
              category: null,
              quantity: 1,
              unit: null,
              expiry_date: null,
              expiry_kind: 'none',
              expiry_text: null,
              suggested_location: 'fridge',
              confidence: { name: 0.4, expiry_date: 0 },
            },
          ],
        },
      }),
    },
  });

  await page.goto('/inventory');
  await openPhoto(page);
  await page.getByTestId('library-input').setInputFiles({
    name: 'IMG_0003.png',
    mimeType: 'image/png',
    buffer: await bigPhoto(page, 4032, 3024),
  });

  await expect(page.getByText('We found 2 items')).toBeVisible();
  const first = page.getByRole('region', { name: 'Item 1' });
  const second = page.getByRole('region', { name: 'Item 2' });
  await expect(first.getByRole('button', { name: /^Name Greek yoghurt/ })).toBeVisible();
  await expect(first.getByRole('button', { name: /^Use by 3 Feb 2099/ })).toBeVisible();
  // The name was hard to read: marked Check, and fixed in its sheet.
  await second.getByRole('button', { name: /^Name Chedar, Check/ }).click();
  const sheet = page.getByRole('dialog', { name: 'Name' });
  await expect(sheet).toContainText('Not sure about this one');
  await sheet.getByLabel('Name').fill('Cheddar');
  await sheet.getByRole('button', { name: 'Done' }).click();

  await page.getByLabel(/Keep a small thumbnail/).check();
  await page.getByRole('button', { name: 'Add 2 items' }).click();

  await expect(page.getByRole('status').filter({ hasText: '2 items added' })).toBeVisible();
  await expect(page).toHaveURL(/\/inventory$/);
  await expect(page.locator('.inventory-row', { hasText: 'Greek yoghurt' })).toContainText(
    'Use by 3 Feb 2099',
  );
  await expect(page.locator('.inventory-row', { hasText: 'Cheddar' })).toBeVisible();

  // One photo, one call; the image went as a resized JPEG, not the 4032px original.
  expect(backend.calls).toHaveLength(1);
  const body = backend.calls[0]!.body as { mode: string; image: string };
  expect(body.mode).toBe('items');
  const jpeg = Buffer.from(body.image, 'base64');
  expect(jpeg.subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]));
  expect(backend.uploads).toEqual([
    expect.stringMatching(new RegExp(`^${HOUSEHOLD_ID}/.+-thumb\\.jpg$`)),
  ]);
});

// Req 2.5: when reading fails for a reason worth retrying, "Try again" resends
// the same photo without picking it again.
test('a failed read can be retried with the same photo', async ({ page }) => {
  let attempts = 0;
  const backend = await fakeBackend(page, {
    functions: {
      extract: () =>
        ++attempts === 1
          ? { status: 500, json: { error: 'upstream failed' } }
          : {
              json: {
                items: [
                  {
                    name: 'Smoked paprika',
                    brand: null,
                    category: null,
                    quantity: 1,
                    unit: 'jar',
                    expiry_date: null,
                    expiry_kind: 'none',
                    expiry_text: null,
                    suggested_location: 'spice_rack',
                    confidence: { name: 0.9, expiry_date: 0 },
                  },
                ],
              },
            },
    },
  });

  await page.goto('/photo');
  await page.getByTestId('library-input').setInputFiles({
    name: 'IMG_0004.png',
    mimeType: 'image/png',
    buffer: await bigPhoto(page, 1200, 900),
  });
  await expect(page.getByRole('alert')).toContainText('Something went wrong reading the photo.');
  await page.getByRole('button', { name: 'Try again' }).click();

  const item = page.getByRole('region', { name: 'What we read' });
  await expect(item.getByRole('button', { name: /^Name Smoked paprika/ })).toBeVisible();
  await expect(item.getByRole('button', { name: 'Spices' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  expect(backend.calls).toHaveLength(2);
  expect(backend.calls[1]!.body).toEqual(backend.calls[0]!.body);
});
