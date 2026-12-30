import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
  name: string;
  private?: boolean;
  bin: Record<string, string>;
  files: string[];
  publishConfig?: { access?: string; provenance?: boolean };
  dependencies?: Record<string, string>;
};

// CD-25: the package is scoped and the command keeps its unscoped name.
test('the package is @crashdummy/docs and its command is crashdummy-docs', () => {
  expect(pkg.name).toBe('@crashdummy/docs');
  expect(pkg.bin).toEqual({ 'crashdummy-docs': './dist/cli.js' });
});

// CD-40: publishable. A scoped package is private on npm unless access is public.
test('the package is publishable as a public scoped package with provenance', () => {
  expect(pkg).not.toHaveProperty('private');
  expect(pkg.publishConfig).toEqual({ access: 'public', provenance: true });
});

// Only the bundle ships; README and LICENSE are added by the packer. @crashdummy/shared is inlined,
// so it must never become a runtime dependency.
test('the tarball ships only dist, and @crashdummy/shared is not a runtime dependency', () => {
  expect(pkg.files).toEqual(['dist']);
  expect(Object.keys(pkg.dependencies ?? {})).toEqual(['oxc-parser', 'tokenx']);
});
