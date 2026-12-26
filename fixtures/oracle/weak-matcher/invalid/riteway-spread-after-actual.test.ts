import { assert } from 'riteway';
import { readStatus } from './status.js';

// the spread after actual replaces it with readStatus(), so the operands are not 1 and 1
test('reads the status', () => {
  // expect: oracle/weak-matcher
  assert({ given: 'g', should: 's', actual: 1, expected: 1, ...{ actual: readStatus() } });
});
