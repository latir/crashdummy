import { describe, it } from 'vitest';

function check({ expect }: { expect: (v: unknown) => { toBe(x: unknown): void } }, value: number) {
  expect(value).toBe(1);
}

describe('suite', () => {
  // a different function that happens to share the name, registered as a test body
  function check() {}
  // expect: oracle/no-assertion
  it('x', check);
});

// expect: oracle/no-assertion
it('y', () => {
  check({ expect: () => ({ toBe() {} }) }, 2);
});
