import { expect, test } from 'vitest';

// querySelector gives null when nothing matches, and toBeDefined passes on null
test('finds the canvas', () => {
  const el = document.querySelector('canvas');
  // expect: oracle/weak-matcher
  expect(el).toBeDefined();
});

// find gives undefined when nothing matches, and not.toBeNull passes on undefined
test('finds the row', () => {
  const row = rows.find((r) => r.id === 1);
  // expect: oracle/weak-matcher
  expect(row).not.toBeNull();
});
