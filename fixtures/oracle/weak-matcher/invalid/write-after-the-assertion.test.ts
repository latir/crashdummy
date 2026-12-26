import { expect, test } from 'vitest';

// the query runs after the check, so the check sees undefined
test('shows the canvas', () => {
  let value;
  // expect: oracle/weak-matcher
  expect(value).toBeTruthy();
  value = document.querySelector('canvas');
});
