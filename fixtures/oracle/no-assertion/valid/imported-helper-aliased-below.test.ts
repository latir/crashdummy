import { it } from 'vitest';
import { verify } from './h.js';

it('uses an alias of an imported helper, declared below', () => {
  expectOk(1);
});

// no body to read here: it is the imported helper, so its name is what there is to go on
const expectOk = verify;
