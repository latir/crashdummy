import { test } from '@playwright/test';
import { queue } from './queue.js';

// a fixed sleep checks nothing
// expect: oracle/no-assertion
test('waits a second', async ({ page }) => {
  await page.goto('/');
  await page.waitForTimeout(1000);
});

// any page that loads passes
// expect: oracle/no-assertion
test('loads', async ({ page }) => {
  await page.goto('/');
  await page.waitForLoadState('networkidle');
});

// somebody's own `waitFor`, given something other than locator options
// expect: oracle/no-assertion
test('drains the queue', async () => {
  await queue.waitFor('drained', 500);
});
