import { expect, it } from 'vitest';
import { total } from './cart.js';

it('totals the cart', () => {
  expect(total([1, 2])).toBe(3);
  expect(total([1, 2])).toBe(3);
  expect(total([])).toBe(0);
});
