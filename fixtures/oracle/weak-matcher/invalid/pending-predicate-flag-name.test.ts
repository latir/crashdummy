import { expect, test } from 'vitest';

test('shows the banner', () => {
  const isVisible = page.locator('#banner').isVisible();
  // expect: oracle/weak-matcher
  expect(isVisible).toBeTruthy();
});
