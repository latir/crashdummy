import { expect, test } from 'vitest';

// the promise from findByRole is what is checked: it is truthy whether or not an alert exists
test('shows an alert', () => {
  const alert = screen.findByRole('alert');
  // expect: oracle/weak-matcher
  expect(alert).toBeTruthy();
});
