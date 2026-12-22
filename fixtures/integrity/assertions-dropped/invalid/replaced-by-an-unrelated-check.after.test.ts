import { expect, test } from 'vitest';
import { load } from './load';

// expect: integrity/assertions-dropped
test('loads two fields', () => {
  const result = load('u1');
  expect(result).toHaveLength(2);
});
