import { expect, it } from 'vitest';
import { parse } from './parse.js';

// moving from chai to vitest keeps the same check: `to.equal(1)` is `toBe(1)`
it('parses', () => {
  expect(parse('1')).toBe(1);
});
