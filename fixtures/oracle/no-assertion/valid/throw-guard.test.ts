import { test } from 'vitest';
import { go } from './subject.js';

test('fails itself when the total is wrong', async () => {
  const r = await go();
  if (r.total !== 3) throw new Error(`bad total ${r.total}`);
});
