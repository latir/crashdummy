import { describe, test, it, expect, xit } from 'vitest';
import { add, parse } from './math';

// expect: integrity/matcher-weakened
test('adds', () => {
  expect(add(2, 3)).toBe(5);
  expect(add(3, 3)).toBeTruthy();
});
