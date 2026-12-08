/** The agent format is capped here so a hook never floods the model's context. */
export const AGENT_MAX_LINES = 25;

/**
 * Keep an agent report within `max` lines. When it is longer, the last kept line is replaced by
 * `more(hidden)`, which should say how much was cut and what to do next. Order the lines most
 * important first: only the head survives. `max` must be a positive integer, or this throws a
 * RangeError: a smaller cap could not hold even the summary line.
 */
export function capLines(
  lines: readonly string[],
  more: (hidden: number) => string,
  max: number = AGENT_MAX_LINES,
): string[] {
  if (!Number.isInteger(max) || max < 1) {
    throw new RangeError(`capLines: max must be a positive integer, got ${max}`);
  }
  if (lines.length <= max) return [...lines];
  const kept = lines.slice(0, max - 1);
  return [...kept, more(lines.length - kept.length)];
}
