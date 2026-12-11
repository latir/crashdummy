import { defineConfig } from 'vitest/config';

/** The dogfood run parses seven large repos: it has its own config (`pnpm test:dogfood`). */
export const DOGFOOD_TESTS = ['packages/docs/test/dogfood.test.ts'];

export default defineConfig({
  test: {
    include: [
      'packages/*/test/**/*.test.ts',
      'packages/*/src/**/*.test.ts',
      'corpus/tools/**/*.test.mjs',
    ],
    // fixtures hold intentionally weak tests; they are data, never run. The dogfood test runs
    // on its own so its load never shares the CPU with the unit suite.
    exclude: [
      '**/node_modules/**',
      'fixtures/**',
      'corpus/cases/**',
      'corpus/.pool/**',
      ...DOGFOOD_TESTS,
    ],
  },
});
