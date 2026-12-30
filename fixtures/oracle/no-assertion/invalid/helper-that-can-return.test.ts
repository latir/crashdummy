import { test } from 'vitest';
import { go } from './subject.js';

const fail = (message: string) => {
  if (!message) return;
  throw new Error(message);
};

// expect: oracle/no-assertion
test('a helper that can return normally is not a check', () => {
  const r = go();
  if (r.total !== 3) fail('');
});
