import { expect, test } from 'vitest';

// .resolves checks the value the promise settles to: a findBy that rejects on a miss is a check
test('shows an alert', async () => {
  await expect(screen.findByRole('alert')).resolves.toBeDefined();
});
