import { it } from 'vitest';
import { load } from './load.js';

// the context's `expect`, under another name, or reached through the context object
it.concurrent('renamed in the pattern', ({ expect: check }) => {
  check(load()).toBe(1);
});

it.concurrent('through the context object', (ctx) => {
  ctx.expect(load()).toBe(1);
});
