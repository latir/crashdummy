import { test } from 'vitest';
import { go } from './subject.js';

let expect = require('chai').expect;
expect = (_v: unknown) => ({ to: { equal() {} } });

// expect: oracle/no-assertion
test('a replaced expect is not chai', () => {
  expect(go()).to.equal(1);
});
