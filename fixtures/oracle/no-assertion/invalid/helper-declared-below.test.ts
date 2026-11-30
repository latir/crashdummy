import { it } from 'vitest';
import { load } from './load.js';

// expect: oracle/no-assertion
it('function declared below', async () => {
  expectLoaded(await load());
});

// expect: oracle/no-assertion
it('arrow declared below', async () => {
  expectReady(await load());
});

// expect: oracle/no-assertion
it('method of an object declared below', async () => {
  checks.expectDone(await load());
});

function expectLoaded(value: unknown) {
  return value;
}
const expectReady = (value: unknown) => value;
const checks = {
  expectDone(value: unknown) {
    return value;
  },
};
