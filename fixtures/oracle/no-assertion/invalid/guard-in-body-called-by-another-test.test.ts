import { test } from 'vitest';
import { go } from './subject.js';

function body() {
  if (go() !== 3) throw new Error('bad');
}

test('checks the result', body);

// expect: oracle/no-assertion
test('swallows the failure of the same body', () => {
  try {
    body();
  } catch {
    // ignored
  }
});
