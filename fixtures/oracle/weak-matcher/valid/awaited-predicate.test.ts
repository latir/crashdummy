import { expect, test } from 'vitest';

// awaited, isVisible() gives the yes or no the check needs
test('shows the banner', async () => {
  const shown = await page.locator('#banner').isVisible();
  expect(shown).toBeTruthy();
});
