import { expect, test } from 'vitest';
import { items } from './fixtures.js';

// a `let` has no value the rule can see, so the name is all there is to go on
test('a flag set on the way', () => {
  let saw = false;
  for (const item of items) {
    if (item.ok) saw = true;
  }
  // expect: oracle/weak-matcher
  expect(saw).toBeTruthy();
});
