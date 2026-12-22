import { expect, test } from 'vitest';
import { load } from './load';

test('loads the user', () => {
  const result = load('u1');
  expect(result).toHaveProperty('id');
  expect(result).toHaveProperty('email');
});
