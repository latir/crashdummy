import { test } from 'vitest';
import { go } from './subject.js';

function login() {
  const token = process.env.TOKEN;
  if (!token) throw new Error('no token');
  return token;
}

// expect: oracle/no-assertion
test('a guarded throw in a setup helper is not a check', () => {
  login();
  go();
});
