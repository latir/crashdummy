import { test } from '@playwright/test';
import * as chai from 'chai';
import { load } from './load.js';

test('loads', async () => {
  await chai.expect(load()).to.eventually.equal(3);
});

test('rejects', () => {
  return chai.expect(load()).to.be.rejected;
});

test('navigates', async ({ page }) => {
  await page.goto('/');
  await page.waitForURL('/done');
});
