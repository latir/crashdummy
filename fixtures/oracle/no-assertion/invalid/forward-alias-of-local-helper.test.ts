import { it } from 'vitest';

// expect: oracle/no-assertion
it('calls an alias of a helper declared below, and the helper checks nothing', () => {
  expectOk();
});

const expectOk = check;
function check() {}
