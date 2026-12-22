import { expect, test } from 'vitest';
import { load } from './load';

// expect: integrity/assertions-dropped
test('loads the user', () => {
  const result = load('u1');
  expect(result).toHaveProperty('email');
});

test('loads the name', () => {
  const result = load('u1');
  expect(result).toHaveProperty('name');
});
