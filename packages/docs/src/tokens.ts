import { estimateTokenCount } from 'tokenx';

/**
 * Token estimate (spec §5). Model families split text differently, so no single count fits them
 * all: the report gives a range. `estimateTokens` is its low end and `highTokens` its high end.
 * Every token number in the report comes from these two functions. It is always an estimate.
 *
 * The low end is tokenx's rule-based count, calibrated on OpenAI's `o200k_base`. The version is
 * pinned exactly, since a new one can change the numbers.
 */
export function estimateTokens(text: string): number {
  return estimateTokenCount(text);
}

/**
 * High end over low end: the most token-hungry model family checked, current Claude. Pre-4.7
 * Claude used 1.04 times the tokenx count over 90 agent files (measured with an unofficial
 * tokenizer), and Anthropic says Claude 4.7 and later use about 30% more tokens than that.
 */
export const TOKEN_HIGH_FACTOR = 1.35;

/** The high end of the range for a low-end count, or a sum of them. */
export function highTokens(low: number): number {
  return Math.round(low * TOKEN_HIGH_FACTOR);
}
