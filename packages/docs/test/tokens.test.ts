// Token range (CD-55, spec §5): a low and a high end that cover the model families checked.
import { describe, expect, test } from 'vitest';
import { estimateTokens, highTokens, TOKEN_HIGH_FACTOR } from '../src/tokens.js';

describe('token range', () => {
  test('low end: pinned values, so a tokenx change that moves the numbers fails here', () => {
    expect(estimateTokens('')).toBe(0);
    expect(estimateTokens('Run `pnpm test` before every commit.\n')).toBe(9);
    expect(estimateTokens('# Ünïcode ✓\n\nfour')).toBe(7);
  });

  test('high end: the low end times the factor, rounded', () => {
    expect(TOKEN_HIGH_FACTOR).toBe(1.35);
    expect(highTokens(0)).toBe(0);
    expect(highTokens(1)).toBe(1);
    expect(highTokens(1000)).toBe(1350);
  });

  test('linear on long input without spaces', () => {
    const start = performance.now();
    estimateTokens('a'.repeat(2_000_000));
    estimateTokens('字'.repeat(2_000_000));
    expect(performance.now() - start).toBeLessThan(1000);
  });
});
