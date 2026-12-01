import { it } from 'vitest';
import { load } from './load.js';

function body({ expect }: { expect: (v: unknown) => { toBe(x: unknown): void } }) {
  expect(load()).toBe(1);
}

// the same callback in two forms: it is the context in the first, so it counts, whatever order
it('plain', body);
it.each([1, 2])('row %s', body);
