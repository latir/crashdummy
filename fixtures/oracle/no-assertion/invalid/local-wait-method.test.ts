import { test } from 'vitest';

// a method written in this file is followed, whatever it is called: this one checks nothing
const queue = {
  waitFor() {},
  waitForURL(_url: string) {},
};

// expect: oracle/no-assertion
test('drains', async () => {
  await queue.waitFor();
});

// expect: oracle/no-assertion
test('navigates', async () => {
  await queue.waitForURL('/done');
});
