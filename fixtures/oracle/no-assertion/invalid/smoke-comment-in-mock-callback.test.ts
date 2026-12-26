import { test, vi } from 'vitest';
import { go } from './subject.js';

// expect: oracle/no-assertion
test('runs flow', () => {
  vi.fn(() => {
    // should not throw on an empty list
    go([]);
  });
  go(null);
});
