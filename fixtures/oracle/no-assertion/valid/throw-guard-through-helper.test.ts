import { test } from 'vitest';
import { go } from './subject.js';

const fail = (message: string) => {
  throw new Error(message);
};

test('fails through a local helper', () => {
  const r = go();
  if (r.total !== 3) fail(`bad total ${r.total}`);
});
