import { expect, it } from 'vitest';
import { session, checkItem, items } from './page';

// expect: integrity/test-removed
it('keeps the user on the result', () => {
  const result = session({ remember: true });
  expect(result).toHaveProperty('user');
  expect(result).toHaveProperty('session');
});
