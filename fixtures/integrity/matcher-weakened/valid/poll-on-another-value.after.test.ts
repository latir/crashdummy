import { expect, test } from 'vitest';
import { state } from './state';

// a poll records no subject: a different value is not a weaker check on the same one
test('settles', async () => {
  await expect.poll(() => state.title).toBeTruthy();
});
