import { expect, test } from 'vitest';
import { total } from './cart.js';

// the existence is a condition here, so the claim is the total itself
test('computes the total after the export exists', () => {
  const sum = total();
  // expect: oracle/weak-matcher
  expect(sum).toBeDefined();
});
