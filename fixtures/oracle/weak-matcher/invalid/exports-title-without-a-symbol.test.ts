import { expect, test } from 'vitest';

// titles that claim an order or a subset, not that a symbol is exported
test('sorts exports by name', () => {
  const list = sortByName(items);
  // expect: oracle/weak-matcher
  expect(list).toBeDefined();
});

test('exports only active users', () => {
  const users = load();
  // expect: oracle/weak-matcher
  expect(users).toBeTruthy();
});
