import { expect, test } from 'vitest';
import { parse } from './parse';

test('parses', () => {
  expect(parse('a  b')).toEqual(['a', 'b']);
});
