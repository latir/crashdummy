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
  /** Estimated tokens of the whole file (an estimate, never an exact count). */
  tokens: number;
  /** Skills only: estimated tokens of the frontmatter description. */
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
  message: string;
  /** The reference text, for example `src/loader.ts`. */
  ref?: string;
  /** The other copy, for duplicates. */
  related?: { file: string; line: number };
  /** Dead tokens of this finding's own text alone (spec §8); may overlap other findings. */
  deadTokens?: number;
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
  totals: {
    /** Includes skill descriptions whose `descriptionLoad` is `always`. */
    alwaysLoadedTokens: number;
    /** Includes skill descriptions whose `descriptionLoad` is `conditional`. */
    conditionalTokens: number;
    /** Includes skill bodies. */
    onDemandTokens: number;
    /** Sum of per-file dead tokens (spec §8); never more than `alwaysLoadedTokens`. */
    deadTokens: number;
  };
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

/**
 * Totals as far as discovery knows them (spec §2, §4). A file's tokens count by its `load`.
 * A skill's description counts separately, by `descriptionLoad`, only when that is more
 * expensive than the file's `load`; the file then adds only the rest (the body). Otherwise the
 * description is already in the file's tokens. Dead tokens stay 0 until the stale and
 * duplicate checks exist.
 */
export function totalsOf(files: readonly AgentFile[]): DocsReport['totals'] {
  const totals = { alwaysLoadedTokens: 0, conditionalTokens: 0, onDemandTokens: 0, deadTokens: 0 };
  const add = (load: LoadType, tokens: number) => {
    if (load === 'always') totals.alwaysLoadedTokens += tokens;
    else if (load === 'conditional') totals.conditionalTokens += tokens;
    else totals.onDemandTokens += tokens;
  };
  for (const file of files) {
    const separate =
      file.descriptionLoad !== undefined &&
      file.descriptionTokens !== undefined &&
      moreExpensive(file.descriptionLoad, file.load) !== file.load;
    if (separate) {
      const description = Math.min(file.descriptionTokens!, file.tokens);
      add(file.descriptionLoad!, description);
      add(file.load, file.tokens - description);
    } else add(file.load, file.tokens);
  }
  return totals;
}

const byString = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Findings sorted by file, line, rule (spec §2); a finding without a line sorts first. */
export function sortFindings(findings: readonly Finding[]): Finding[] {
  return [...findings].sort(
    (a, b) => byString(a.file, b.file) || (a.line ?? 0) - (b.line ?? 0) || byString(a.rule, b.rule),
  );
}

/** The report for a set of discovered files and their findings. Score stays null until CD-33. */
export function buildReport(
  root: string,
  files: readonly AgentFile[],
  findings: readonly Finding[] = [],
): DocsReport {
  const sorted = [...files].sort((a, b) => byString(a.path, b.path));
  return {
    ...emptyReport(root),
    files: sorted,
    findings: sortFindings(findings),
    totals: totalsOf(sorted),
  };
}
