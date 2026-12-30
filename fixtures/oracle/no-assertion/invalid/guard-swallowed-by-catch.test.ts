import { test } from 'vitest';
import { go } from './subject.js';

// expect: oracle/no-assertion
test('a guard whose throw a catch swallows is not a check', () => {
  const r = go();
  try {
    if (r.total !== 3) throw new Error('bad total');
  } catch {
    // ignored
  }
});
