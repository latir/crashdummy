import { test } from 'vitest';
import { go } from './subject.js';

function body() {
  const r = go();
  if (r.total !== 3) throw new Error(`bad total ${r.total}`);
}

test('fails itself when the total is wrong', body);
