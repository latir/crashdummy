import { expect, test } from 'vitest';

// a variable key is not read as its own name: `Promise[resolve]` is not `Promise.resolve`
const resolve = 'reject';
const failure = new Error('x');

test('rejects', async () => {
  await expect(Promise[resolve](failure)).rejects.toBeDefined();
});
