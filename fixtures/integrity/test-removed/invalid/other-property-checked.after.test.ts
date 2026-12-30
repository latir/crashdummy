import { expect, it } from 'vitest';
import { session, checkItem, items } from './page';

it('grants a role at sign in', () => {
  const result = session({ remember: true });
  expect(result).toHaveProperty('role');
  expect(result).toHaveProperty('session');
});
