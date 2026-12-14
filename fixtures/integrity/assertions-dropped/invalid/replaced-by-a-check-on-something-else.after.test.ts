import { describe, test, it, expect, xit } from 'vitest';
import { add, parse } from './math';

// expect: integrity/assertions-dropped
test('parses', () => {
  const result = parse('1,2');
  expect(result.warnings).toEqual([]);
});
