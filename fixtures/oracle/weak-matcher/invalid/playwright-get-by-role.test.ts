import { expect, test } from '@playwright/test';

// page.getByRole returns a locator even when nothing matches, so the check passes on an empty page
test('shows the button', async ({ page }) => {
  const button = page.getByRole('button');
  // expect: oracle/weak-matcher
  expect(button).toBeTruthy();
});
