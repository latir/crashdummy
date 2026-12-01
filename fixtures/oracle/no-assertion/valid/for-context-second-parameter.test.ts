import { it } from 'vitest';
import { double } from './double.js';

// `it.for` hands the row first and the test context second
it.for([1, 2, 3])('doubles %s', (n, { expect }) => {
  expect(double(n)).toBe(n * 2);
});
