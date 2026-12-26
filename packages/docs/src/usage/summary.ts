/**
 * The usage section of the report (spec §15): what Claude Code was recorded opening on this
 * machine, and a second score that also counts the descriptions of unused skills, commands and
 * subagents as dead. The main score does not change.
 */
import type { AgentFile, DocsReport, UsageSummary } from '../report.js';
import { scoreOf, totalDeadTokens } from '../score.js';
import { HARNESS, dateOf, type Access } from './log.js';
import { SKILL_FILE, trackable } from './match.js';

/** "Unused" looks back this many days. */
export const WINDOW_DAYS = 30;
/** The second score needs this many days of history. */
export const MIN_DAYS = 14;
const DAY = 86_400_000;

export interface UsageInput {
  report: DocsReport;
  aliases: ReadonlyMap<string, readonly string[]>;
  read: (path: string) => string;
  log: readonly Access[];
  /** The report root below the repository's top, with a trailing slash, or `''`. */
  prefix: string;
  now: Date;
}

/** A skill's folder counts as one thing: any file in it opened means the skill was used. */
function units(files: readonly AgentFile[]): Map<string, string[]> {
  const folders = files
    .filter((f) => SKILL_FILE.test(f.path))
    .map((f) => [f.path.slice(0, -'SKILL.md'.length), f.path] as const);
  const out = new Map<string, string[]>();
  for (const file of files) {
    const unit = folders.find(([dir]) => file.path.startsWith(dir))?.[1] ?? file.path;
    let members = out.get(unit);
    if (!members) out.set(unit, (members = []));
    members.push(file.path);
  }
  return out;
}

export function usageOf({ report, aliases, read, log, prefix, now }: UsageInput): UsageSummary {
  const today = dateOf(now);
  const from = dateOf(new Date(now.getTime() - (WINDOW_DAYS - 1) * DAY));
  const past = log.filter((a) => a.harness === HARNESS && a.date <= today);
  const since = past.reduce<string | null>((a, b) => (a && a < b.date ? a : b.date), null);
  const days = since ? Math.round((Date.parse(today) - Date.parse(since)) / DAY) + 1 : 0;

  const last = new Map<string, string>();
  for (const a of past) {
    if (a.date < from || !a.file.startsWith(prefix)) continue;
    const path = a.file.slice(prefix.length);
    for (const alias of aliases.get(path) ?? [path]) {
      if ((last.get(alias) ?? '') < a.date) last.set(alias, a.date);
    }
  }

  const opened: UsageSummary['opened'] = [];
  const unopened: string[] = [];
  for (const [unit, members] of units(trackable(report.files, aliases))) {
    const dates = members.flatMap((m) => last.get(m) ?? []).sort();
    if (dates.length > 0) opened.push({ file: unit, last: dates.at(-1)! });
    else unopened.push(unit);
  }

  const loaded = new Set(
    report.files.filter((f) => f.descriptionLoad === 'always').map((f) => f.path),
  );
  const enough = days >= MIN_DAYS;
  const dead = enough
    ? Math.min(
        report.totals.alwaysLoadedTokens,
        totalDeadTokens(
          report.files,
          [
            ...report.findings.map((f) => ({
              ...f,
              ...(f.deadTokens && !f.deadLines && f.line !== undefined
                ? { deadLines: [[f.line, f.endLine ?? f.line]] as const }
                : {}),
            })),
            ...unopened
              .filter((file) => loaded.has(file))
              .map((file) => ({
                rule: 'usage/unopened',
                severity: 'info' as const,
                file,
                message: '',
                deadLines: [[1, Number.MAX_SAFE_INTEGER]] as const,
              })),
          ],
          read,
          aliases,
        ),
      )
    : null;

  return {
    harness: HARNESS,
    since,
    days,
    windowDays: WINDOW_DAYS,
    minDays: MIN_DAYS,
    score: dead === null ? null : scoreOf(report.totals.alwaysLoadedTokens, dead),
    unusedTokens: dead === null ? null : Math.max(0, dead - report.totals.deadTokens),
    opened,
    unopened,
  };
}
