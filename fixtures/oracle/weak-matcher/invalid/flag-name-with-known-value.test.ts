import assert from 'node:assert';
import { test } from 'node:test';
import { isRejected, items } from './commands.js';

// a flag-like name does not override a value the code can see
test('a constant with a flag name', () => {
  const ok = true;
  // expect: oracle/weak-matcher
  assert.ok(ok);
});

test('a rejected list with a flag name', () => {
  const rejected = items.filter(isRejected);
  // expect: oracle/weak-matcher
  assert.ok(rejected);
});
