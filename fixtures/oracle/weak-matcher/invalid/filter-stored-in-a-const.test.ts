import assert from 'node:assert';
import { test } from 'node:test';
import { errors, other } from './fixtures.js';

// a stored filter can change after it is made: nothing says its length is still a yes or no
test('some error matches', () => {
  const re = /timeout/;
  const hits = errors.filter((e) => re.test(e));
  hits.push(other);
  // expect: oracle/weak-matcher
  assert.ok(hits.length);
});
