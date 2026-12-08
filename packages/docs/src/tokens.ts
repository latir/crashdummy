/**
 * Token estimate (spec §5): `ceil(characters / 4)`. Every token number in the report comes from
 * this one function, so a real tokenizer can be swapped in here. It is always an estimate.
 * Characters are Unicode code points, not UTF-16 units.
 */
export function estimateTokens(text: string): number {
  let chars = 0;
  for (const _ of text) chars++;
  return Math.ceil(chars / 4);
}
