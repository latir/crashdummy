import { assert } from 'riteway';
import { build } from './list.js';

// riteway's object form checks `actual` against `expected` for deep equality
test('builds the list', () => {
  assert({ given: 'two items', should: 'hold both', actual: build(), expected: ['a', 'b'] });
});
