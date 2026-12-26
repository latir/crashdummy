import assert from 'node:assert';
import { expect, test } from 'vitest';
import { items, trace } from './fixtures.js';

test('a flag set on the way', () => {
  let saw = false;
  for (const item of items) {
    if (item.ok) saw = true;
  }
  expect(saw).toBeTruthy();
});

test('a visibility check that may fail', async () => {
  const none = await el.isVisible().catch(() => false);
  expect(none).toBeTruthy();
});

test('a denied trace', () => {
  assert.ok(trace.denied);
});
