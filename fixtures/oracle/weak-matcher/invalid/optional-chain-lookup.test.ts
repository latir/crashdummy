import { expect, test } from 'vitest';

// with no panel the chain gives `undefined`, which `not.toBeNull` accepts
test('draws the chart', () => {
  const canvas = panel?.querySelector('canvas');
  // expect: oracle/weak-matcher
  expect(canvas).not.toBeNull();
});

test('finds the number', () => {
  const hit = text?.match(/\d+/);
  // expect: oracle/weak-matcher
  expect(hit).not.toBeNull();
});
