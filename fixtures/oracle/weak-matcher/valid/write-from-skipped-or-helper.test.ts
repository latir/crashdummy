import { expect, test } from 'vitest';

// a write in a skipped test, or in a helper nothing calls, does not change the value this test checks
let node = document.querySelector('canvas');
const reset = () => {
  node = 'none';
};

test('finds the canvas', () => {
  expect(node).toBeTruthy();
});

test.skip('old layout', () => {
  node = 'none';
});
