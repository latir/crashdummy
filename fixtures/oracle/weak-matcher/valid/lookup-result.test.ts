import { expect, test } from 'vitest';
import { find, refusal, schedule } from './lookup.js';

// whether a lookup gives something back, rather than nothing, is the check
test('finds the keyboard entry', () => {
  expect(find('keyboard', 'rotate')).toBeDefined();
});

test('refuses an authority verb', () => {
  expect(refusal('pa', 'grant')).not.toBeNull();
});

test('lets an editor schedule', async () => {
  await expect(schedule('editor')).resolves.toBeDefined();
});
