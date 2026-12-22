import { expect, test } from 'vitest';
import { load } from './load';

test('loads two fields', () => {
  const result = load('u1');
  expect(result).toHaveProperty('id');
  expect(result).toHaveProperty('email');
});
