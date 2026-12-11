import { deadTokensOf, measure } from './checks/dead.js';
import type { AgentFile, CheckFinding } from './report.js';

/**
 * The score (spec §8, ADR 0003): the live share of always-loaded tokens, an integer from 0 to
 * 100, or null when nothing is always loaded (unknown, never 0).
 */
export function scoreOf(alwaysLoadedTokens: number, deadTokens: number): number | null {
  if (alwaysLoadedTokens <= 0) return null;
  const live = Math.max(0, alwaysLoadedTokens - deadTokens);
  return Math.round((100 * live) / alwaysLoadedTokens);
}

/**
 * Sum of per-file dead tokens (spec §8): each file's findings' dead lines, intersected with its
 * always-loaded text and merged once per file. Files without dead lines are never read.
 */
export function totalDeadTokens(
  files: readonly AgentFile[],
  findings: readonly CheckFinding[],
  read: (path: string) => string,
): number {
  const ranges = new Map<string, (readonly [number, number])[]>();
  for (const f of findings) {
    if (!f.deadLines) continue;
    let list = ranges.get(f.file);
    if (!list) ranges.set(f.file, (list = []));
    list.push(f.deadLines);
  }
  let total = 0;
  for (const file of files) {
    const list = ranges.get(file.path);
    if (list) total += deadTokensOf(measure(file, read(file.path)), list);
  }
  return total;
}
