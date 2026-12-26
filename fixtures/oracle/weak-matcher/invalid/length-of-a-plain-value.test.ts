import { expect, test } from 'vitest';
import { go } from './go.js';

test('has some hits', () => {
  const hits = go();
  // expect: oracle/weak-matcher
  expect(hits.length).toBeTruthy();
});
