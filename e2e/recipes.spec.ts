import { expect, test } from '@playwright/test';

// E2E builds have no backend, so this covers navigation, layout and the
// no-service message. The search itself is covered by unit tests with a fake.
test('Recipes opens from the bottom bar, and the bar fits on a phone', async ({ page }) => {
  await page.goto('/inventory');
  await page.getByRole('link', { name: 'Recipes' }).click();
  await expect(page).toHaveURL(/\/recipes$/);
  await expect(page.getByRole('heading', { name: 'Recipes', exact: true })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Ideas' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByText(/need the online service/)).toBeVisible();

  const nav = page.getByRole('navigation', { name: 'Main' });
  const overflow = await nav.evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);

  // Nothing saved yet, so the Saved tab can't be opened.
  await expect(page.getByRole('tab', { name: 'Saved' })).toBeDisabled();
});
