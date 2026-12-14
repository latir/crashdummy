import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
  name: string;
  private?: boolean;
  bin: Record<string, string>;
};

// CD-25: the package is scoped, the command keeps its unscoped name, and releasing is a later step.
test('the package is @crashdummy/docs and its command is crashdummy-docs', () => {
  expect(pkg.name).toBe('@crashdummy/docs');
  expect(Object.keys(pkg.bin)).toEqual(['crashdummy-docs']);
  expect(pkg.private).toBe(true);
});
