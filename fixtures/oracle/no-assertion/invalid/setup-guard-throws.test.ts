import { test } from 'vitest';
import { go } from './subject.js';

// expect: oracle/no-assertion
test('a precondition guard is not a check', async () => {
  if (!process.env.API_KEY) throw new Error('missing API_KEY');
  await go();
});
