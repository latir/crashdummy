import type { AgentFile, CheckFinding } from '../report.js';

export type { CheckFinding };

/** What a check sees. Checks only read; they never write (ADR 0001). */
export interface CheckContext {
  /** Absolute path of the report root. */
  root: string;
  /** Discovered agent files, sorted by path. */
  files: readonly AgentFile[];
  /** Reads a file by root-relative POSIX path. Cached; throws if missing. */
  read(path: string): string;
}

export type Check = (ctx: CheckContext) => CheckFinding[];
