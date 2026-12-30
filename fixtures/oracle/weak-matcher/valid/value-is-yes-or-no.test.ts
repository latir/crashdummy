import assert from 'node:assert';
import { expect, test } from 'vitest';
import { items, trace } from './fixtures.js';

test('a visibility check that may fail', async () => {
  const none = await el.isVisible().catch(() => false);
  expect(none).toBeTruthy();
});

test('a denied trace', () => {
  assert.ok(trace.denied);
});
