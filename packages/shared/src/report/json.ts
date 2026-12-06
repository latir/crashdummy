/**
 * JSON for adapters and scripts: two-space indent and keys in the order the value was built, so
 * the same input gives byte-identical output and diffs stay small.
 *
 * Throws a TypeError when the value has no JSON form (`undefined`, a function, a symbol, or a
 * `toJSON()` that returns undefined), so the result is always a string.
 */
export function stableJson(value: unknown): string {
  const json = JSON.stringify(value, null, 2) as string | undefined;
  if (json === undefined) throw new TypeError('stableJson: value has no JSON representation');
  return json;
}
