import { expect, test } from 'vitest';
import { parse } from './parse';

const HAS_PARSER = process.env.NO_PARSER === undefined;

// one of these runs per call: the tests are still declared, through the wrapper
function parserTest(name: string, fn: () => void) {
  if (HAS_PARSER) return test(name, fn);
  return test.skip(name, fn);
}

parserTest('parses a number', () => {
  expect(parse('1')).toBe(1);
});

parserTest('parses a list', () => {
  expect(parse('1,2')).toEqual([1, 2]);
});
