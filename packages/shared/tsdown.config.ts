import { defineConfig } from 'tsdown';

// Consumers inline this package (it is their devDependency); oxc-parser stays external.
export default defineConfig({
  entry: ['src/index.ts'],
  format: 'esm',
  platform: 'node',
  target: 'node20',
  dts: true,
  clean: true,
  fixedExtension: false,
});
