import { scoreOf, totalDeadTokens } from './score.js';

/**
 * The report every docs check adds to (spec §2, docs/crashdummy-docs/spec.md). Kept in its own
 * module: later tickets extend these types (new finding kinds, new totals) without touching the
 * CLI or the formatters.
 */

/**
 * When an agent file's text enters the agent's context (spec §4, ADR 0002).
 * `always`: every session. `conditional`: only when the agent works in a matching part of the
 * repo (a subtree or a glob). `on-demand`: only when the agent or user chooses to open it.
 */
export type LoadType = 'always' | 'conditional' | 'on-demand';

/** Most expensive first: when harnesses disagree about a file, the earlier one wins. */
export const LOAD_ORDER: readonly LoadType[] = ['always', 'conditional', 'on-demand'];

/** The more expensive of two load types (spec §4). */
export function moreExpensive(a: LoadType, b: LoadType): LoadType {
  return LOAD_ORDER.indexOf(a) <= LOAD_ORDER.indexOf(b) ? a : b;
}

export type Severity = 'info' | 'warn' | 'error';

/** One agent file found under the report root. */
export interface AgentFile {
  /** Path relative to the report root, with forward slashes. */
  path: string;
  /** Registry entry ids that matched it, sorted. */
  harnesses: string[];
  /** Most expensive load across the harnesses that matched. */
  load: LoadType;
  /** Size on disk. */
  bytes: number;
  /** Estimated tokens of the whole file: `ceil(characters / 4)` (spec §5), never an exact count. */
  tokens: number;
  /** Skills only: estimated tokens of the frontmatter description (same estimate). */
  descriptionTokens?: number;
  /** Skills only: when the description is loaded; absent when it is never loaded. */
  descriptionLoad?: 'always' | 'conditional';
  /** The loading rule that matched it is not yet verified (spec §3). */
  provisional?: true;
}

export interface Finding {
  /** Stable rule id, for example `stale/missing-path`. */
  rule: string;
  severity: Severity;
  /** Path relative to the report root. */
  file: string;
  /** 1-based line, when the finding points at one. */
  line?: number;
  /** Last line (1-based, inclusive) when the finding spans several: a duplicate section. */
  endLine?: number;
  message: string;
  /** The reference text, for example `src/loader.ts`. */
  ref?: string;
  /** The other copy, for duplicates. */
  related?: { file: string; line: number };
  /** Dead tokens of this finding's own text alone (spec §8); may overlap other findings. */
  deadTokens?: number;
  /**
   * The line ranges (1-based, inclusive) of this finding's dead text, when it has dead tokens
   * and that text is not its whole `line`–`endLine` span: a whole copied file with dead sections
   * (spec §7, §8), whose span also holds live sections and the text between them.
   */
  deadLines?: readonly (readonly [number, number])[];
  /**
   * A whole copied file (spec §7) whose every compared section is dead for every agent tool that
   * loads it: deleting the file loses none of its compared sections. Absent otherwise.
   */
  removable?: true;
}

/**
 * A finding as a check returns it. `deadLines` lists the line ranges (1-based, inclusive) the
 * finding makes dead where they are always loaded (spec §8): a stale finding's own line, a dead
 * duplicate copy's section, or each dead section of a whole copied file. `buildReport` reads it
 * for the dead-token totals and keeps it in the report only when the finding has dead tokens and
 * the ranges are not just its own span.
 */
export type CheckFinding = Finding;

/** What Claude Code was recorded opening on this machine (spec §15). Only with `--usage`. */
export interface UsageSummary {
  harness: string;
  /** The first day in this repository's log (UTC), or null when nothing is recorded. */
  since: string | null;
  /** Days of history, `since` and today included. */
  days: number;
  windowDays: number;
  minDays: number;
  /** The score with unused skill, command and subagent descriptions dead; null before `minDays`. */
  score: number | null;
  /** Dead tokens the usage adds to `totals.deadTokens`; null with `score`. */
  unusedTokens: number | null;
  /** Opened in the window: a skill's folder is one entry, named by its `SKILL.md`. */
  opened: { file: string; last: string }[];
  /** Not recorded as opened in the window. */
  unopened: string[];
}

export interface DocsReport {
  /** Bumped on a breaking change to this shape, once published. */
  version: 1;
  /** The path that was audited, as given on the command line. */
  root: string;
  /** Sorted by path. */
  files: AgentFile[];
  /** Sorted by file, line, rule. */
  findings: Finding[];
  /** Share of always-loaded tokens that are live, out of 100, or null when nothing is always loaded. */
  score: number | null;
  /** Token totals by load type. Every token number in the report is an estimate (spec §5). */
  totals: {
    /** The headline number (spec §5). Includes skill descriptions whose `descriptionLoad` is `always`. */
    alwaysLoadedTokens: number;
    /** Includes skill descriptions whose `descriptionLoad` is `conditional`. */
    conditionalTokens: number;
    /** Includes skill bodies. */
    onDemandTokens: number;
    /** Sum of per-file dead tokens (spec §8); never more than `alwaysLoadedTokens`. */
    deadTokens: number;
  };
  /** Only with `--usage`. */
  usage?: UsageSummary;
}

export function emptyReport(root: string): DocsReport {
  return {
    version: 1,
    root,
    files: [],
    findings: [],
    score: null,
    totals: { alwaysLoadedTokens: 0, conditionalTokens: 0, onDemandTokens: 0, deadTokens: 0 },
  };
}

/** One load-typed share of a file's tokens (spec §4). */
export interface TokenPart {
  /** `file`: the whole file. A skill whose description loads apart: `description` and `body`. */
  part: 'file' | 'description' | 'body';
  load: LoadType;
  /** Estimated tokens (spec §5). */
  tokens: number;
}

/**
 * What a file counts as, by load type (spec §4). A skill counts twice: its description by
 * `descriptionLoad`, but only when that is more expensive than the file's `load`, and the rest
 * (the body) by `load`. Otherwise the description is already in the file's tokens and the file
 * is one part. The parts always sum to the file's `tokens`. Totals and the pretty inventory both
 * read this, so they cannot disagree.
 */
export function tokenParts(file: AgentFile): TokenPart[] {
  const { descriptionLoad, descriptionTokens } = file;
  if (
    descriptionLoad === undefined ||
    descriptionTokens === undefined ||
    moreExpensive(descriptionLoad, file.load) === file.load
  ) {
    return [{ part: 'file', load: file.load, tokens: file.tokens }];
  }
  const description = Math.min(descriptionTokens, file.tokens);
  return [
    { part: 'description', load: descriptionLoad, tokens: description },
    { part: 'body', load: file.load, tokens: file.tokens - description },
  ];
}

/**
 * Load-type totals (spec §2, §4, §5): the sum of every file's `tokenParts`. Each real file counts
 * once: `aliases` (`aliasesOf`) groups the paths of one real file, and a group counts as one file
 * with the most expensive load and description load of its paths. Dead tokens are filled by
 * `buildReport` (spec §8).
 */
export function totalsOf(
  files: readonly AgentFile[],
  aliases?: ReadonlyMap<string, readonly string[]>,
): DocsReport['totals'] {
  const totals = { alwaysLoadedTokens: 0, conditionalTokens: 0, onDemandTokens: 0, deadTokens: 0 };
  for (const { load, tokens } of realFiles(files, aliases).flatMap(tokenParts)) {
    if (load === 'always') totals.alwaysLoadedTokens += tokens;
    else if (load === 'conditional') totals.conditionalTokens += tokens;
    else totals.onDemandTokens += tokens;
  }
  return totals;
}

/** One file per alias group: the first path by `files` order, merged with its aliases. */
function realFiles(
  files: readonly AgentFile[],
  aliases?: ReadonlyMap<string, readonly string[]>,
): AgentFile[] {
  if (!aliases) return [...files];
  const merged = new Map<readonly string[] | string, AgentFile>();
  for (const file of files) {
    const group = aliases.get(file.path) ?? file.path;
    const seen = merged.get(group);
    if (!seen) {
      merged.set(group, { ...file });
      continue;
    }
    seen.load = moreExpensive(seen.load, file.load);
    if (file.descriptionLoad) {
      seen.descriptionLoad = seen.descriptionLoad
        ? (moreExpensive(seen.descriptionLoad, file.descriptionLoad) as 'always' | 'conditional')
        : file.descriptionLoad;
    }
    if (file.descriptionTokens !== undefined) {
      seen.descriptionTokens = Math.max(seen.descriptionTokens ?? 0, file.descriptionTokens);
    }
  }
  return [...merged.values()];
}

const byString = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Findings sorted by file, line, rule (spec §2); a finding without a line sorts first. */
export function sortFindings(findings: readonly Finding[]): Finding[] {
  return [...findings].sort(
    (a, b) => byString(a.file, b.file) || (a.line ?? 0) - (b.line ?? 0) || byString(a.rule, b.rule),
  );
}

/**
 * A report finding: `deadLines` dropped when the finding has no dead tokens or the ranges are
 * just its own `line`–`endLine` span, which the finding already says.
 */
function withoutDeadLines(finding: CheckFinding): Finding {
  const out = { ...finding };
  const ranges = out.deadLines;
  const own =
    ranges?.length === 1 &&
    ranges[0]![0] === out.line &&
    ranges[0]![1] === (out.endLine ?? out.line);
  if (!ranges || !out.deadTokens || own) delete out.deadLines;
  else out.deadLines = ranges.map(([a, b]) => [a, b] as const);
  return out;
}

/**
 * The report for a set of discovered files and their findings, with the score and dead tokens
 * (spec §8). `read` gives a file's text by report path; it is needed only when a finding has
 * `deadLines`. `aliases` groups paths of the same real file (`aliasesOf`), so dead lines found
 * through one path count where that text is always loaded.
 */
export function buildReport(
  root: string,
  files: readonly AgentFile[],
  findings: readonly CheckFinding[] = [],
  read: (path: string) => string = (path) => {
    throw new Error(`buildReport: no reader for ${path}`);
  },
  aliases?: ReadonlyMap<string, readonly string[]>,
): DocsReport {
  const sorted = [...files].sort((a, b) => byString(a.path, b.path));
  const totals = totalsOf(sorted, aliases);
  totals.deadTokens = Math.min(
    totals.alwaysLoadedTokens,
    totalDeadTokens(sorted, findings, read, aliases),
  );
  return {
    ...emptyReport(root),
    files: sorted,
    findings: sortFindings(findings.map(withoutDeadLines)),
    score: scoreOf(totals.alwaysLoadedTokens, totals.deadTokens),
    totals,
  };
}
