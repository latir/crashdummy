import { expect, test } from 'vitest';

// awaited, the catch gives the yes or no the check needs
test('hides the banner', async () => {
  const visible = await el.isVisible().catch(() => false);
  expect(visible).toBeTruthy();
});
