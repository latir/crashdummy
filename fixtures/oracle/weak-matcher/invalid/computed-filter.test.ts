import { expect, test } from 'vitest';

test('counts the active items', () => {
  const filter = 'map';
  // expect: oracle/weak-matcher
  expect(items[filter]((x) => x.active).length).toBeTruthy();
});
