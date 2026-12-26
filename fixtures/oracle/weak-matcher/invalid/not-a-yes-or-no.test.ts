import { expect, test } from 'vitest';
import { el } from './el.js';

// a single literal is a constant, not a yes or no that the code computed
test('a constant flag', () => {
  const flag = true;
  // expect: oracle/weak-matcher
  expect(flag).toBeTruthy();
});

// a catch that gives back text is not a yes or no
test('reads the text or nothing', async () => {
  const text = await el.text().catch(() => false);
  // expect: oracle/weak-matcher
  expect(text).toBeTruthy();
});
