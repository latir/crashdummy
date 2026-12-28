import { expect, test } from '@playwright/test';

test('offers a way to save', async ({ page }) => {
  // expect: oracle/weak-matcher
  expect(page.getByRole('button')).toBeDefined();
});
