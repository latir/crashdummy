/**
 * JSON for adapters and scripts: two-space indent and keys in the order the value was built, so
 * the same input gives byte-identical output and diffs stay small.
 */
export function stableJson(value: unknown): string {
  return JSON.stringify(value, null, 2);
}
