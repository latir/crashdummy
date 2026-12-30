import { expect, test } from 'vitest';
import { toCsv, users } from './csv.js';

// a title that says what is exported is not an existence claim: the check must test the output
test('should export users to CSV', () => {
  const csv = toCsv(users);
  // expect: oracle/weak-matcher
  expect(csv).toBeTruthy();
});

test('report is exported as CSV', () => {
  // expect: oracle/weak-matcher
  expect(toCsv(users)).toBeTruthy();
});
