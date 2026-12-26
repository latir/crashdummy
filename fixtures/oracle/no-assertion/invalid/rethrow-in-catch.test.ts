import { test } from 'vitest';
import { go } from './subject.js';

// expect: oracle/no-assertion
test('a rethrow in catch is not a check', () => {
  try {
    go();
  } catch (e) {
    if ((e as Error).name !== 'Expected') throw e;
  }
});
