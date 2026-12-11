import { describe, expect, test } from 'vitest';
import { GROWTH_TIMEOUT, growthRatio, growthRatioAsync } from './helpers/growth.js';

/**
 * Quadratic work that its input caches, like a per-context measure: only the first run on an
 * input pays. Timing a reused input would time the cache hit and call it constant.
 */
function cachedQuadratic(n: number) {
  const input = { n, result: undefined as number | undefined };
  return () => {
    if (input.result !== undefined) return input.result;
    let sum = 0;
    for (let i = 0; i < input.n; i++) for (let j = 0; j < input.n; j++) sum = (sum + i * j) | 0;
    return (input.result = sum);
  };
}

describe('growth helper', () => {
  // Copilot round 2 on PR #36: samples reused the inputs of the calibration and warm-up runs,
  // so work cached on its input was measured as cache hits.
  test(
    'times uncached work: a cached quadratic is still seen as quadratic',
    { timeout: GROWTH_TIMEOUT },
    () => {
      expect(growthRatio(cachedQuadratic, 200)).toBeGreaterThan(32);
    },
  );

  test('the async variant too', { timeout: GROWTH_TIMEOUT }, async () => {
    const ratio = await growthRatioAsync((n) => {
      const work = cachedQuadratic(n);
      return Promise.resolve(() => Promise.resolve(work()));
    }, 200);
    expect(ratio).toBeGreaterThan(32);
  });
});
