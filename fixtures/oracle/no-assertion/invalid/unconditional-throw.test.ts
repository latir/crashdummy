import { test } from 'vitest';

// expect: oracle/no-assertion
test('an unconditional throw is a todo, not a check', () => {
  throw new Error('todo');
});
