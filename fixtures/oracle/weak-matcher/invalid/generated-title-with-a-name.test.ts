import { expect, test } from 'vitest';
import { order } from './order.js';

// the title names a behaviour, so the smoke exemption does not apply
test('should create an order', () => {
  const made = order();
  // expect: oracle/weak-matcher
  expect(made).toBeTruthy();
});
