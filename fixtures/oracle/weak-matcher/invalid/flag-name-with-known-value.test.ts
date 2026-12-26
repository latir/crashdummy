import assert from 'node:assert';
import { test } from 'node:test';
import { isRejected, items, update } from './commands.js';

// a flag-like name does not override a value the code can see
test('a bare source with a flag name', () => {
  const ok = update('a');
  // expect: oracle/weak-matcher
  assert.ok(ok);
});

test('a rejected list with a flag name', () => {
  const rejected = items.filter(isRejected);
  // expect: oracle/weak-matcher
  assert.ok(rejected);
});
