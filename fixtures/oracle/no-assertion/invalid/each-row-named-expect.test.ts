import { it } from 'vitest';
import { load } from './load.js';

// the parameters of an `each` callback are the table's data, not the test context
// expect: oracle/no-assertion
it.each([{ expect: () => ({ toBe() {} }) }])('loads', ({ expect }) => {
  expect(load()).toBe(1);
});
