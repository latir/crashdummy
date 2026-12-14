import { describe, test, it, expect, xit } from 'vitest';
import { add, parse } from './math';

test('parses', () => {
  const result = parse('1,2');
  expect(result.items).toEqual([1, 2]);
  expect(result.warnings).toBeDefined();
});
