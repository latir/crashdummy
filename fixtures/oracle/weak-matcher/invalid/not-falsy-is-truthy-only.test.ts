import { expect, test } from 'vitest';
import { make } from './make.js';

// `not.toBeFalsy()` only says the value is truthy: it is not a check on what the value is
test('makes a token', () => {
  const token = make();
  // expect: oracle/weak-matcher
  expect(token).not.toBeFalsy();
});
