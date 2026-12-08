/**
 * What the stale checks ask about the repo beyond the agent files: does a path exist, does any
 * path end with it, which `package.json` files are there, which paths does git ignore. Built
 * lazily and cached per check context, so a run that finds nothing to look up walks nothing.
 * Reads only.
 */
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { ALWAYS_SKIP_DIRS, SKIP_SUFFIX, runGit } from '../discover.js';
import type { CheckContext } from './context.js';

export interface Repo {
  /** A root-relative path exists as a file or directory (a committed `x.fixture` counts as `x`). */
  exists(path: string): boolean;
  /** Some file or directory in the repo is `path` or ends with `/path`. */
  hasSuffix(path: string): boolean;
  /** Root-relative paths of every `package.json`, sorted. */
  packageJsons(): readonly string[];
  /** The subset of `paths` git ignores; empty without git or outside a repository. */
  ignored(paths: readonly string[]): ReadonlySet<string>;
}

const cache = new WeakMap<CheckContext, Repo>();

/** The repo index for one check context, shared by every check in a run. */
export function repoOf(ctx: CheckContext): Repo {
  let repo = cache.get(ctx);
  if (!repo) cache.set(ctx, (repo = createRepo(ctx.root)));
  return repo;
}

function createRepo(root: string): Repo {
  let all: { paths: string[]; packages: string[] } | null = null;
  const index = () => {
    if (all) return all;
    const paths: string[] = [];
    const packages: string[] = [];
    const visit = (rel: string) => {
      let entries;
      try {
        entries = readdirSync(rel === '' ? root : join(root, rel), { withFileTypes: true });
      } catch {
        return; // unreadable directory: nothing known inside it
      }
      for (const entry of entries) {
        const path = rel === '' ? entry.name : `${rel}/${entry.name}`;
        if (entry.isDirectory()) {
          if (ALWAYS_SKIP_DIRS.has(entry.name)) continue;
          paths.push(path);
          visit(path);
        } else {
          paths.push(path.endsWith(SKIP_SUFFIX) ? path.slice(0, -SKIP_SUFFIX.length) : path);
          if (entry.name === 'package.json' && entry.isFile()) packages.push(path);
        }
      }
    };
    visit('');
    all = { paths, packages: packages.sort() };
    return all;
  };
  return {
    exists: (path) =>
      existsSync(join(root, path)) || existsSync(join(root, `${path}${SKIP_SUFFIX}`)),
    hasSuffix: (path) => index().paths.some((p) => p === path || p.endsWith(`/${path}`)),
    packageJsons: () => index().packages,
    ignored: (paths) => {
      if (paths.length === 0) return new Set();
      // Exit 1 (nothing ignored) and 128 (no repository) both read as "nothing ignored".
      const out = runGit(['check-ignore', '--', ...paths], root);
      return new Set((out ?? '').split('\n').filter((p) => p !== ''));
    },
  };
}
