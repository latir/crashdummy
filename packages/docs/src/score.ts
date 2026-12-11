import { deadTokensOf, measure, type Measures } from './checks/dead.js';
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
 *
 * `aliases` maps a path to every path of the same real file (`aliasesOf`). A finding on a
 * path that is not loaded whole (a conditional rule file, or a skill whose description alone is
 * always loaded, that the root `CLAUDE.md` symlinks to) has its lines counted on the first alias
 * by path whose whole file is always loaded, where the duplicate check found them loaded; failing
 * that, on its own path if it has always-loaded text, else on the first alias that has some.
 * Merged with that entry's own lines, so nothing counts twice.
 */
export function totalDeadTokens(
  files: readonly AgentFile[],
  findings: readonly CheckFinding[],
  read: (path: string) => string,
  aliases: ReadonlyMap<string, readonly string[]> = new Map(),
): number {
  const byPath = new Map(files.map((f) => [f.path, f]));
  const measures = new Map<string, Measures>();
  const measured = (file: AgentFile) => {
    let m = measures.get(file.path);
    if (!m) measures.set(file.path, (m = measure(file, read(file.path))));
    return m;
  };
  const hasAlways = (file: AgentFile | undefined) => {
    const always = file && measured(file).always;
    return always != null && always[1] > always[0];
  };
  const target = (path: string) => {
    const own = byPath.get(path);
    if (!own || own.load === 'always') return path;
    const group = aliases.get(path) ?? [];
    // A whole-file always-loaded alias first: a skill's own always-loaded text is only its
    // description, which would drop the dead body lines that `CLAUDE.md` loads through it.
    const whole = group.find((p) => byPath.get(p)?.load === 'always');
    if (whole !== undefined) return whole;
    if (hasAlways(own)) return path;
    return group.find((p) => hasAlways(byPath.get(p))) ?? path;
  };
  const ranges = new Map<string, (readonly [number, number])[]>();
  for (const f of findings) {
    if (!f.deadLines) continue;
    const path = target(f.file);
    let list = ranges.get(path);
    if (!list) ranges.set(path, (list = []));
    list.push(f.deadLines);
  }
  let total = 0;
  for (const file of files) {
    const list = ranges.get(file.path);
    if (list) total += deadTokensOf(measured(file), list);
  }
  return total;
}
