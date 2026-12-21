import { expect, test } from 'vitest';
import { parse } from './parse';

test('parses a number', () => {
  expect(parse('1')).toBe(1);
});

test('parses a list', () => {
  expect(parse('1,2')).toEqual([1, 2]);
});
