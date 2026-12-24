import { expect, it } from 'vitest';
import { total } from './cart.js';

// the copy went and the empty-cart check moved to its own test: nothing is lost
it('totals the cart', () => {
  expect(total([1, 2])).toBe(3);
});

it('totals an empty cart', () => {
  expect(total([])).toBe(0);
});
