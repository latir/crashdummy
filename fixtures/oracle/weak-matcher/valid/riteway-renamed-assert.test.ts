import { assert as check, describe } from 'riteway';
import { test } from 'vitest';

test('adds', () => {
  check({ given: 'two numbers', should: 'add', actual: add(1, 2), expected: 3 });
});
