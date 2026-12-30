import { test } from 'vitest';
import { retry, go } from './subject.js';

// expect: oracle/no-assertion
test('a throw in a callback handed to retry is not a check', async () => {
  let n = 0;
  await retry(() => {
    n++;
    if (n < 3) throw new Error('again');
  });
  go();
});
