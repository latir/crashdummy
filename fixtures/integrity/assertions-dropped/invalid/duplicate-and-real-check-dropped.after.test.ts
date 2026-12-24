import { expect, it } from 'vitest';
import { total } from './cart.js';

// the copy going is fine, but the empty-cart check is gone too
// expect: integrity/assertions-dropped
it('totals the cart', () => {
  expect(total([1, 2])).toBe(3);
});
