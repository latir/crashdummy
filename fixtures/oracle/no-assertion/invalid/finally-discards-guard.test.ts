import { test } from 'vitest';
import { go } from './subject.js';

// expect: oracle/no-assertion
test('a guard that a finally returns past checks nothing', () => {
  try {
    if (go() !== 3) throw new Error('bad');
  } finally {
    return;
  }
});
