import { test } from 'vitest';
import { go } from './subject.js';

// Should not throw on an empty list
// expect: oracle/no-assertion
test('runs the flow', () => {
  go([]);
});
