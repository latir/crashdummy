import { assert } from 'riteway';
import { go } from './go.js';

// quoted static keys name actual and expected, so this is a deep equality check
test('adds the item', () => {
  assert({ given: 'g', should: 's', 'actual': go(), 'expected': 1 });
});
