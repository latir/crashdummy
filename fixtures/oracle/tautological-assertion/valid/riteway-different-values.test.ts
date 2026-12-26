import { assert } from 'riteway';
import { go } from './go.js';

test('adds the item', () => {
  const result = go();
  assert({ given: 'g', should: 's', actual: result, expected: 2 });
});
