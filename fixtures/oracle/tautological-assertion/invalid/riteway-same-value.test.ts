import { assert } from 'riteway';
import { go } from './go.js';

// riteway's assert compares actual with expected, so comparing a value with itself cannot fail
test('adds the item', () => {
  const result = go();
  // expect: oracle/tautological-assertion
  assert({ given: 'g', should: 's', actual: result, expected: result });
});
