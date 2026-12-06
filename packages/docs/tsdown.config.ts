import { defineConfig } from 'tsdown';

// One bundled ESM file with a shebang, like the crashdummy CLI.
export default defineConfig({
  entry: { cli: 'src/cli.ts' },
  format: 'esm',
  platform: 'node',
  target: 'node20',
  clean: true,
  fixedExtension: false,
  banner: '#!/usr/bin/env node',
});
