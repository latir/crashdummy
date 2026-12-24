import type { Dirent } from 'node:fs';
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
  /**
   * Lists a directory (absolute path) with file types, as `readdirSync(dir, { withFileTypes:
   * true })` does; throws when it cannot be read. The CLI shares one cache with the walk, so no
   * directory is listed twice in a run (CD-44). Default: `readdirSync`.
   */
  readdir?(dir: string): Dirent[];
}

export type Check = (ctx: CheckContext) => CheckFinding[];
