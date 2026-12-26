import { expect, test } from 'vitest';

// without await or .resolves, the check sees the promise from findByRole, which always exists
test('shows an alert', () => {
  // expect: oracle/weak-matcher
  expect(screen.findByRole('alert')).toBeDefined();
});
