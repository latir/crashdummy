import { defineConfig } from 'vitest/config';
import { DOGFOOD_TESTS } from './vitest.config.js';

/** The labelled dogfood set (crashdummy-docs spec §11 row 2), run apart from the unit suite. */
export default defineConfig({
  test: {
    include: DOGFOOD_TESTS,
  },
});
