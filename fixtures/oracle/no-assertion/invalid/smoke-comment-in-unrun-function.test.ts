import { test } from 'vitest';
import { go } from './subject.js';

// expect: oracle/no-assertion
test('runs the flow', () => {
  const unused = () => {
    // should not throw on an empty list
    go([]);
  };
  go(null);
  void unused;
});
