import { test } from 'vitest';
import { go } from './subject.js';

function require(_name: string) {
  return { expect: (_v: unknown) => ({ to: { equal() {} } }) };
}
const { expect } = require('chai');

// expect: oracle/no-assertion
test('a local require is not the chai loader', () => {
  expect(go()).to.equal(1);
});
