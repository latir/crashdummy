import { realpathSync } from 'node:fs';
import { join } from 'node:path';
import type { AgentFile } from './report.js';

/** Per run (its `files` array): the root it was computed for and its groups. */
const cache = new WeakMap<
  readonly AgentFile[],
  { root: string; groups: ReadonlyMap<string, readonly string[]> }
>();

/**
 * Aliases (spec §7, §8): each agent file's path mapped to every path of the run that resolves to
 * the same real file (a symlink, such as `CLAUDE.md` → `AGENTS.md`), itself included, sorted. A
 * path that cannot be resolved (not on disk) stands for itself. The duplicate check and the
 * score read the same mapping, so a dead copy found through one path is scored on the path that
 * loads it. Cached per `files` array, so one run resolves each path once.
 */
export function aliasesOf(
  root: string,
  files: readonly AgentFile[],
): ReadonlyMap<string, readonly string[]> {
  const hit = cache.get(files);
  if (hit?.root === root) return hit.groups;
  const byReal = new Map<string, string[]>();
  for (const { path } of files) {
    let real = `\0${path}`;
    try {
      real = realpathSync(join(root, path));
    } catch {
      // not on disk (a virtual context): the path stands for itself
    }
    let group = byReal.get(real);
    if (!group) byReal.set(real, (group = []));
    if (!group.includes(path)) group.push(path);
  }
  const groups = new Map<string, readonly string[]>();
  for (const group of byReal.values()) {
    group.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    for (const path of group) groups.set(path, group);
  }
  cache.set(files, { root, groups });
  return groups;
}
