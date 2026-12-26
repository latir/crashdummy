import assert from 'node:assert';
import { test } from 'node:test';
import { errors } from './fixtures.js';

// `errors.filter(fn).length` is true when any error matches
test('some error matches', () => {
  const re = /timeout/;
  const hits = errors.filter((e) => re.test(e));
  assert.ok(hits.length);
});
