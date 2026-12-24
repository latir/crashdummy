import { test } from 'vitest';
import { parse } from './parse.js';

// a smoke test on purpose, and not inside a describe: the whole title is read
test('gracefully ignores bad input', () => {
  parse('{');
});
