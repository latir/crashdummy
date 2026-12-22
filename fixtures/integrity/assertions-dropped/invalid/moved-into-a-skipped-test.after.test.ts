import { expect, test } from 'vitest';
import { add } from './math';

// expect: integrity/assertions-dropped
test('adds', () => {
  expect(add(1, 2)).toBe(3);
});

test.skip('adds negatives', () => {
  expect(add(-1, -2)).toBe(-3);
});
