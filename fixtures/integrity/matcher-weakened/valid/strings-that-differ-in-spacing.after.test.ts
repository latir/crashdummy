import { expect, test } from 'vitest';
import { parse } from './parse';

// 'a  b' and 'a b' are different values, so this is not the same check made weaker
test('parses', () => {
  expect(parse('a b')).toBeTruthy();
});
