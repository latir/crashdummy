import { expect, test } from '@playwright/test';
import * as chai from 'chai';
import { load } from './load.js';

// these settle later: nothing waits for them, so a failure is lost
test('loads', async () => {
  // expect: oracle/swallowed-async
  chai.expect(load()).to.eventually.equal(3);
});

test('rejects', async () => {
  // expect: oracle/swallowed-async
  chai.expect(load()).to.be.rejected;
});

test('navigates', async ({ page }) => {
  await page.goto('/');
  // expect: oracle/swallowed-async
  page.waitForURL('/done');
  await expect(page).toHaveTitle('Done');
});
