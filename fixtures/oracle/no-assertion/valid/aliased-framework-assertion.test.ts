import { expect as expectCheck, it } from 'vitest';
import { load } from './load.js';

it('an aliased expect with a matcher is one assertion', async () => {
  expectCheck(await load()).toBe(1);
});
