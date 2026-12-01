import { it } from 'vitest';

function check({ expect }: { expect: (v: unknown) => { toBe(x: unknown): void } }, value: number) {
  expect(value).toBe(1);
}

// `test` here is a parameter, so this is not a test registration and `check` is not a callback
function register(test: (name: string, body: unknown) => void) {
  test('fake', check);
}
register(() => {});

// expect: oracle/no-assertion
it('a real test that calls the helper with a no-op', () => {
  check({ expect: () => ({ toBe() {} }) }, 2);
});
