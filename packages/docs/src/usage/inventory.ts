import { readFileSync, type Dirent } from 'node:fs';
import { join } from 'node:path';
import { aliasesOf, realPaths } from '../aliases.js';
import { discover, listDir, walk, type GitRunner } from '../discover.js';
import type { AgentFile } from '../report.js';

export interface Inventory {
  files: AgentFile[];
  aliases: ReadonlyMap<string, readonly string[]>;
  read(path: string): string;
  /** A path's real path, root-relative. */
  real(path: string): string;
}

/** The discovered files under `root`, for the commands that need no checks. */
export function inventoryOf(root: string, git: GitRunner): Inventory {
  const listings = new Map<string, Dirent[]>();
  const readdir = (dir: string) => {
    let entries = listings.get(dir);
    if (entries === undefined) listings.set(dir, (entries = listDir(dir)));
    return entries;
  };
  const options = { git, readdir };
  const files = discover(root, { ...options, paths: walk(root, options) });
  return {
    files,
    aliases: aliasesOf(root, files),
    read: (path) => readFileSync(join(root, path), 'utf8'),
    real: realPaths(root),
  };
}
