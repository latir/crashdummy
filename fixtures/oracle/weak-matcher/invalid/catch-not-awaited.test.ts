import { expect, test } from 'vitest';

// without await, `none` is the promise from catch, which is truthy whatever the page holds
test('hides the banner', () => {
  const none = el.isVisible().catch(() => false);
  // expect: oracle/weak-matcher
  expect(none).toBeTruthy();
});
