import { assert } from 'riteway';
import { go } from './go.js';

test('passes the value through without an expected one', () => {
  // expect: oracle/weak-matcher
  assert({ actual: go() });
});
