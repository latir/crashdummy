import { expect, test } from 'vitest';
import { go } from './subject.js';

let check = require('chai').expect;
check = (v: number) => {
  expect(v).toBe(1);
};

test('a replaced chai binding is the new helper, which asserts', () => {
  check(go());
});
