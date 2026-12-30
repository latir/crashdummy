// Token range (CD-55, spec §5): a low and a high end that cover the model families checked.
import { describe, expect, test } from 'vitest';
import { estimateTokens, highTokens, TOKEN_HIGH_FACTOR } from '../src/tokens.js';
import { expectLinear, GROWTH_TIMEOUT } from './helpers/growth.js';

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

  test.each(['a', '字'])('linear on one long word of %s', { timeout: GROWTH_TIMEOUT }, (char) => {
    expectLinear((n) => {
      const text = char.repeat(n);
      return () => estimateTokens(text);
    }, 100_000);
  });
});
