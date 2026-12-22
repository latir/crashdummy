import { expect, test } from 'vitest';
import { state } from './state';

test('settles', async () => {
  await expect.poll(() => state.count).toBe(1);
});
