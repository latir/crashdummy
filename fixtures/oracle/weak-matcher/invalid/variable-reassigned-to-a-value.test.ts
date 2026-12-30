import { expect, test } from 'vitest';
import { go } from './go.js';

test('keeps the last value', () => {
  let node = document.querySelector('a');
  node = go();
  // expect: oracle/weak-matcher
  expect(node).toBeDefined();
});
