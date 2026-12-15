import { expect, test, vi } from 'vitest';
import { buildCleanup } from './cleanup.js';

// the captured function is called, so the code under test is being driven, not ignored
test('cleans up once across repeated calls', async () => {
  const stop = vi.fn();
  const cleanup = buildCleanup(stop);
  await cleanup();
  await cleanup();
  expect(stop).toHaveBeenCalledTimes(1);
});
