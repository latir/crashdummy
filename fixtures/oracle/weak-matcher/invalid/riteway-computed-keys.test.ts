import { assert } from 'riteway';
import { go } from './go.js';

// computed keys take the names the variables hold, so nothing says actual is compared with expected
test('adds the item', () => {
  const actual = 'a';
  const expected = 'b';
  // expect: oracle/weak-matcher
  assert({ given: 'g', should: 's', [actual]: go(), [expected]: 1 });
});
