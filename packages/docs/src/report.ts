/**
 * The report every docs check adds to. Kept in its own module: later tickets extend these
 * types (new finding kinds, new totals) without touching the CLI or the formatters.
 */

/** `always`: loaded on every run. `on-demand`: loaded only when the agent reaches for it. */
export type LoadType = 'always' | 'on-demand';

export type Severity = 'info' | 'warn' | 'error';

/** One agent-facing text file found under the root. */
export interface AgentFile {
  /** Path relative to the report root, with forward slashes. */
  path: string;
  /** Which agent tool's convention matched it, for example `agents-md` or `cursor-rules`. */
  harness: string;
  load: LoadType;
  bytes: number;
  /** Approximate tokens. */
  tokens: number;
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
}

export interface DocsReport {
  /** Bumped on a breaking change to this shape. */
  version: 1;
  /** The path that was audited, as given on the command line. */
  root: string;
  files: AgentFile[];
  findings: Finding[];
  /** Context-efficiency out of 100, or null when there is nothing to score. Null is not 0. */
  score: number | null;
  totals: {
    alwaysLoadedTokens: number;
    onDemandTokens: number;
  };
}

export function emptyReport(root: string): DocsReport {
  return {
    version: 1,
    root,
    files: [],
    findings: [],
    score: null,
    totals: { alwaysLoadedTokens: 0, onDemandTokens: 0 },
  };
}
