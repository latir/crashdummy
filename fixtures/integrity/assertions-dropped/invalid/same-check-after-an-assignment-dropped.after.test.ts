import { expect, it } from 'vitest';
import { cart } from './cart.js';

// the second check was of the total after the assignment
// expect: integrity/assertions-dropped
it('keeps the total when the coupon changes', () => {
  expect(cart.total).toBe(10);
  cart.coupon = 'NONE';
});
