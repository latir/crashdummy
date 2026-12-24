import { expect, it } from 'vitest';
import { cart } from './cart.js';

it('keeps the total when the coupon changes', () => {
  expect(cart.total).toBe(10);
  cart.coupon = 'NONE';
  expect(cart.total).toBe(10);
});
