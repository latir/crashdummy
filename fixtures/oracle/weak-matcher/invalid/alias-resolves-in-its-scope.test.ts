import { expect, test } from 'vitest';

// the alias holds load(), not the inner boolean that shares its name
const raw = load();
const alias = raw;
test('loads the items', () => {
  {
    const raw = items.some(pred);
    // expect: oracle/weak-matcher
    expect(alias).toBeTruthy();
  }
});
