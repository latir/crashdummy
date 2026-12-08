import { defineConfig } from 'tsdown';

// @crashdummy/shared is inlined (it is a devDependency); oxc-parser stays external.
export default defineConfig({
  entry: ['src/index.ts'],
  format: 'esm',
  platform: 'node',
  target: 'node20',
  dts: true,
  clean: true,
  fixedExtension: false,
  deps: { alwaysBundle: ['@crashdummy/shared'], neverBundle: ['oxc-parser'] },
});
