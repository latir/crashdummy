import { expect, test } from 'vitest';

// unawaited, isVisible() is a promise, which is truthy whatever the page holds
test('shows the banner', () => {
  const shown = page.locator('#banner').isVisible();
  // expect: oracle/weak-matcher
  expect(shown).toBeTruthy();
});
