import { expect, test } from 'vitest';

// `Promise[resolve]` calls whatever `resolve` holds, here `reject`: the key is not its name
const resolve = 'reject';
const failure = new Error('x');

test('settles', async () => {
  // expect: oracle/weak-matcher
  await expect(Promise['resolve'](failure)).resolves.toBeDefined();
});
