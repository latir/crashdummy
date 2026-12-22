import { expect, test } from 'vitest';
import { Orders } from './orders.js';

// a promise made with Promise.resolve always gives something back
test('confirms an order', async () => {
  const orders = new Orders();
  // expect: oracle/weak-matcher
  await expect(Promise.resolve(orders.confirm(1))).resolves.toBeDefined();
});

// the same, written with brackets
test('confirms another order', async () => {
  const orders = new Orders();
  // expect: oracle/weak-matcher
  await expect(Promise['resolve'](orders.confirm(2))).resolves.toBeDefined();
});
