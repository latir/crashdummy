import { expect, test } from 'vitest';
import { parse } from './parse';

function parserTest(name: string, fn: () => void) {
  return test(name, fn);
}

parserTest('parses a list', () => {
  const result = parse('1,2');
  expect(result).toEqual([1, 2]);
  expect(result).toHaveLength(2);
});
