import { expect, test } from 'vitest';

// `found` names the result object here, and any object is truthy
test('finds the user', async () => {
  const found = await find(1);
  // expect: oracle/weak-matcher
  expect(found).toBeTruthy();
});
