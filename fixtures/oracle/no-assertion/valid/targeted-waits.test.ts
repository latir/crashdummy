import { test } from '@playwright/test';

// a wait that names its target fails the test when the target never comes
test('deleting returns to the list', async ({ page }) => {
  await page.getByRole('button', { name: 'Delete' }).click();
  await page.waitForURL('**/entitylist/**');
});

test('opens the preview', async ({ page }) => {
  await page.getByRole('button', { name: 'Preview' }).click();
  await page.locator('.preview').waitFor({ state: 'visible' });
});

test('shows the rows', async ({ page }) => {
  await page.goto('/rows');
  await page.waitForSelector('.row');
});

test('saves', async ({ page }) => {
  await page.getByRole('button', { name: 'Save' }).click();
  await page.waitForResponse('**/api/save');
});

test('starts the download', async ({ page }) => {
  await page.getByText('Export').click();
  await page.waitForEvent('download');
});

test('finishes rendering', async ({ page }) => {
  await page.goto('/chart');
  await page.waitForFunction(() => document.querySelectorAll('svg path').length > 0);
});
