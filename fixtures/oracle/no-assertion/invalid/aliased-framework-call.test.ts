import * as v from 'vitest';
import { expect as expectCheck, it } from 'vitest';
import { load } from './load.js';

// the framework under another name is still the framework: a call with no matcher checks nothing
// expect: oracle/no-assertion
it('aliased expect with no matcher', async () => {
  expectCheck(await load());
});

// expect: oracle/no-assertion
it('namespace expectTypeOf with no matcher', () => {
  v.expectTypeOf(load);
});
