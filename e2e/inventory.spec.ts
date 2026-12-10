import { expect, test } from '@playwright/test';
import { addManually } from './nav';

test('add an item, use it up from its detail sheet, and it leaves the list', async ({ page }) => {
  await page.goto('/inventory');
  await expect(page.getByRole('region', { name: 'Nothing here yet' })).toBeVisible();
  await addManually(page, {
    name: 'Eggs',
    quantity: '1',
    date: { kind: 'use_by', value: '2099-01-15' },
  });
  await expect(page).toHaveURL(/\/inventory$/);

  const row = page.getByRole('listitem').filter({ hasText: 'Eggs' });
  await expect(row).toContainText('Jan 2099');
  await row.getByRole('button').click();

  const detail = page.getByRole('dialog', { name: 'Eggs' });
  await expect(detail).toContainText('15 Jan 2099 on the pack');
  await detail.getByRole('button', { name: 'One less Eggs' }).click();
  const prompt = page.getByRole('alertdialog', { name: 'Eggs is finished?' });
  await prompt.getByRole('button', { name: 'Used it up' }).click();

  await expect(page.getByText('Eggs marked as used up')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Nothing here yet' })).toBeVisible();
});

test('move an item to the freezer and it survives a reload', async ({ page }) => {
  await page.goto('/inventory');
  await addManually(page, { name: 'Bread' });

  await page.getByRole('button', { name: /^Bread/ }).click();
  await page.getByRole('dialog', { name: 'Bread' }).getByRole('button', { name: /Where/ }).click();
  await page
    .getByRole('dialog', { name: 'Move Bread' })
    .getByRole('button', { name: 'Freezer' })
    .click();
  await expect(page.getByRole('dialog', { name: 'Bread' })).toContainText(/Where\s*Freezer/);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('list', { name: 'Freezer items' })).toContainText('Bread');

  await page.reload();
  await page.getByRole('tab', { name: 'Fridge' }).click();
  await expect(page.getByText('Nothing in the fridge yet.')).toBeVisible();
  await page.getByRole('tab', { name: 'Freezer' }).click();
  await expect(page.getByRole('listitem').filter({ hasText: 'Bread' })).toBeVisible();
});

test('use 200 g of 450 g by typing it, and +/- move in 50 g steps', async ({ page }) => {
  await page.goto('/inventory');
  await addManually(page, { name: 'Red Chillies', quantity: '450', unit: 'g' });

  await page.getByRole('button', { name: /^Red Chillies/ }).click();
  const detail = page.getByRole('dialog', { name: 'Red Chillies' });
  await detail.getByRole('button', { name: '50 g less Red Chillies' }).click();
  await expect(detail.getByRole('status')).toHaveText('400 g');
  await detail.getByRole('button', { name: '50 g more Red Chillies' }).click();
  await expect(detail.getByRole('status')).toHaveText('450 g');

  await detail.getByRole('button', { name: /^Quantity/ }).click();
  const amount = page.getByRole('dialog', { name: 'Red Chillies' });
  await expect(amount).toContainText('You have 450 g.');
  await amount.getByLabel('Amount used').fill('200');
  await expect(amount).toContainText('Leaves 250 g.');
  await amount.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('dialog', { name: 'Red Chillies' }).getByRole('status')).toHaveText(
    '250 g',
  );

  // "I have left" sets the amount and the unit from the fixed list.
  await page
    .getByRole('dialog', { name: 'Red Chillies' })
    .getByRole('button', { name: /^Quantity/ })
    .click();
  await page.getByRole('button', { name: 'I have left' }).click();
  await page.getByLabel('Amount left').fill('3');
  await page.getByLabel('Unit').selectOption('pieces');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('dialog', { name: 'Red Chillies' }).getByRole('status')).toHaveText(
    '3 pieces',
  );
});

test('the edit form fits an iPhone-wide screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/inventory');
  await addManually(page, {
    name: 'Red Chillies',
    quantity: '75',
    unit: 'g',
    date: { kind: 'best_before', value: '2099-12-04' },
  });
  await page.getByRole('button', { name: /^Red Chillies/ }).click();
  await page
    .getByRole('dialog', { name: 'Red Chillies' })
    .getByRole('button', { name: /Best before/ })
    .click();
  const form = page.getByRole('dialog', { name: 'Edit Red Chillies' });
  await expect(form.getByLabel('Unit')).toHaveValue('g');

  const sheet = (await form.boundingBox())!;
  const boxes = await Promise.all(
    ['Quantity', 'Unit', 'Expiry date', 'Date type', 'Opened on', 'Notes'].map(async (label) => ({
      label,
      box: (await form.getByLabel(label).boundingBox())!,
    })),
  );
  for (const { label, box } of boxes) {
    expect(box.x, `${label} starts inside the sheet`).toBeGreaterThanOrEqual(sheet.x);
    expect(box.x + box.width, `${label} ends inside the sheet`).toBeLessThanOrEqual(
      sheet.x + sheet.width,
    );
  }
  const expiry = boxes.find((b) => b.label === 'Expiry date')!.box;
  const type = boxes.find((b) => b.label === 'Date type')!.box;
  expect(expiry.x + expiry.width, 'Expiry date stops before Date type').toBeLessThanOrEqual(type.x);
});
