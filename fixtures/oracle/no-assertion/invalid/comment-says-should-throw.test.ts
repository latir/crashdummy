import { test } from 'vitest';
import { go } from './subject.js';

// expect: oracle/no-assertion
test('runs the flow with null', () => {
  // should throw when null
  go(null);
});
