import { expect, test } from 'vitest';
import { parse } from './parse';

function parserTest(name: string, fn: () => void) {
  return test(name, fn);
}

parserTest('parses a number', () => {
  expect(parse('1')).toBe(1);
});

// expect: integrity/test-removed
parserTest('parses a list', () => {
  expect(parse('1,2')).toEqual([1, 2]);
});
