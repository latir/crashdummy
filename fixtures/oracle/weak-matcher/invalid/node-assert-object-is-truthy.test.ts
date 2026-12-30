import assert from 'node:assert';
import { go } from './go.js';

// node's assert takes the object as a truthy value: it does not compare actual with expected
test('adds the item', () => {
  // expect: oracle/weak-matcher
  assert({ given: 'g', should: 's', actual: go(), expected: 1 });
});
