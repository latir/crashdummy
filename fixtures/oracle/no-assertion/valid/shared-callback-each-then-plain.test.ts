import { it } from 'vitest';
import { load } from './load.js';

function body({ expect }: { expect: (v: unknown) => { toBe(x: unknown): void } }) {
  expect(load()).toBe(1);
}

it.each([1, 2])('row %s', body);
it('plain', body);
