import data from './defaults.json' with { type: 'json' };
import type { Config } from '../config.js';

/** Whether a rule runs when the config says nothing about it. */
export type RuleDefault = 'on' | 'off';

/**
 * Which rules ship on and which ship off. Generated from the labelled corpus by
 * `pnpm corpus:update` (see docs/precision.md): a rule is on only with enough labelled findings
 * and enough precision. A rule that is not listed, such as a diagnostic, is on.
 */
export const ruleDefaults: Readonly<Record<string, RuleDefault>> = data as Record<
  string,
  RuleDefault
>;

/** The ids of the rules that are off, given the config: its `"off"`, and defaults it did not turn `"on"`. */
export function offRules(
  rules: Config['rules'],
  defaults: Readonly<Record<string, RuleDefault>> = ruleDefaults,
): Set<string> {
  const off = new Set<string>();
  for (const [id, state] of Object.entries(defaults)) {
    if (state === 'off' && rules?.[id] !== 'on') off.add(id);
  }
  for (const [id, setting] of Object.entries(rules ?? {})) {
    if (setting === 'off') off.add(id);
  }
  return off;
}
