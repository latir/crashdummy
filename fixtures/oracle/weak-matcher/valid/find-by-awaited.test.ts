import { expect, test } from 'vitest';

// an awaited findBy rejects when nothing matches, so the check does see the lookup
test('shows an alert', async () => {
  const alert = await screen.findByRole('alert');
  expect(alert).toBeTruthy();
});
