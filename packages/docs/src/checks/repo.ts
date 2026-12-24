/**
 * What the stale checks ask about the repo beyond the agent files: does a path exist, does any
 * path end with it, which `package.json` files are there, which paths does git ignore. Built
 * lazily and cached per check context, so a run that finds nothing to look up walks nothing.
 * Reads only.
 */
import type { Dirent } from 'node:fs';
import { join } from 'node:path';
import { realPaths } from '../aliases.js';
import { ALWAYS_SKIP_DIRS, SKIP_SUFFIX, listDir, runGit } from '../discover.js';
import type { CheckContext } from './context.js';

export interface Repo {
  /**
   * A root-relative path exists as a file or directory (a committed `x.fixture` counts as `x`).
   * Each segment is compared case-exactly against its directory's listing, so the answer is the
   * same on case-insensitive file systems (macOS, Windows) as on Linux.
   */
  exists(path: string): boolean;
  /** Entry names of a root-relative directory ('' for the root); empty when it cannot be read. */
  list(dir: string): readonly string[];
  /** Some file or directory in the repo is `path` or ends with `/path`. */
  hasSuffix(path: string): boolean;
  /** Every file and directory under the root (as `hasSuffix` sees them), in walk order. */
  paths(): readonly string[];
  /** The parent directories ('' for the root) of every entry in `paths` named `name`. */
  parentsOf(name: string): readonly string[];
  /**
   * The parent directories of every entry in `paths` whose name, up to its first `.` after the
   * first character, is `stem` (`vite.config.ts` and `vite.ts` under `vite`; `.env.local`
   * under `.env`). For a `stem` with no `.` after its first character, these are exactly the
   * entries whose name starts with `${stem}.`.
   */
  parentsOfStem(stem: string): readonly string[];
  /** Root-relative paths of every `package.json`, sorted. */
  packageJsons(): readonly string[];
  /**
   * The subset of `paths` git ignores; empty without git or outside a repository. Asked by real
   * path: git refuses a path beyond a symlink, and lists the link, never what is behind it.
   * A path ending in `/` is asked as a directory.
   */
  ignored(paths: readonly string[]): ReadonlySet<string>;
  /** A root-relative path's real path, root-relative (`realPaths`, spec §3). */
  real(path: string): string;
}

const cache = new WeakMap<CheckContext, Repo>();

/** The repo index for one check context, shared by every check in a run. */
export function repoOf(ctx: CheckContext): Repo {
  let repo = cache.get(ctx);
  if (!repo) cache.set(ctx, (repo = createRepo(ctx.root, ctx.readdir ?? listDir)));
  return repo;
}

function createRepo(root: string, readdir: (dir: string) => Dirent[]): Repo {
  const real = realPaths(root);
  let all: { paths: string[]; packages: string[] } | null = null;
  const index = () => {
    if (all) return all;
    const paths: string[] = [];
    const packages: string[] = [];
    const visit = (rel: string) => {
      let entries;
      try {
        entries = readdir(rel === '' ? root : join(root, rel));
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
  /** Entry name → parents, and stem → parents, over `index().paths`; built on first use. */
  let names: { byName: Map<string, string[]>; byStem: Map<string, string[]> } | null = null;
  const nameIndex = () => {
    if (names) return names;
    const byName = new Map<string, string[]>();
    const byStem = new Map<string, string[]>();
    const add = (map: Map<string, string[]>, key: string, parent: string) => {
      const list = map.get(key);
      if (list) list.push(parent);
      else map.set(key, [parent]);
    };
    for (const p of index().paths) {
      const at = p.lastIndexOf('/');
      const name = p.slice(at + 1);
      const parent = at === -1 ? '' : p.slice(0, at);
      add(byName, name, parent);
      const dot = name.indexOf('.', 1);
      if (dot !== -1) add(byStem, name.slice(0, dot), parent);
    }
    names = { byName, byStem };
    return names;
  };
  const none: readonly string[] = [];
  const listings = new Map<string, readonly string[]>();
  const list = (dir: string): readonly string[] => {
    let names = listings.get(dir);
    if (!names) {
      try {
        names = readdir(dir === '' ? root : join(root, dir)).map((e) => e.name);
      } catch {
        names = []; // missing or unreadable: nothing known inside it
      }
      listings.set(dir, names);
    }
    return names;
  };
  const exists = (path: string): boolean => {
    let dir = '';
    const segments = path.split('/');
    return segments.every((name, i) => {
      const names = list(dir);
      const last = i === segments.length - 1;
      const found = names.includes(name) || (last && names.includes(`${name}${SKIP_SUFFIX}`));
      dir = dir === '' ? name : `${dir}/${name}`;
      return found;
    });
  };
  return {
    exists,
    list,
    // `p === path || p.endsWith(`/${path}`)` over every path, asked of the paths named like
    // `path`'s last segment only: such a `p` is `${parent}/${name}` with `parent` equal to
    // `path`'s directory or ending with `/${directory}` (any parent when `path` has no `/`).
    hasSuffix: (path) => {
      const at = path.lastIndexOf('/');
      const parents = nameIndex().byName.get(path.slice(at + 1)) ?? none;
      if (at === -1) return parents.length > 0;
      const dir = path.slice(0, at);
      return parents.some((q) => q === dir || q.endsWith(`/${dir}`));
    },
    paths: () => index().paths,
    parentsOf: (name) => nameIndex().byName.get(name) ?? none,
    parentsOfStem: (stem) => nameIndex().byStem.get(stem) ?? none,
    packageJsons: () => index().packages,
    ignored: (paths) => {
      if (paths.length === 0) return new Set();
      const byReal = new Map<string, string[]>();
      for (const path of paths) {
        // A trailing `/` is kept: a directory-only pattern (`test-results/`) matches only it.
        const slash = path.endsWith('/') ? '/' : '';
        const r = real(slash ? path.slice(0, -1) : path) + slash;
        byReal.set(r, [...(byReal.get(r) ?? []), path]);
      }
      // Exit 1 (nothing ignored) and 128 (no repository) both read as "nothing ignored".
      const out = runGit(['check-ignore', '--', ...byReal.keys()], root);
      return new Set(
        (out ?? '')
          .split('\n')
          .filter((p) => p !== '')
          .flatMap((p) => byReal.get(p) ?? []),
      );
    },
    real,
  };
}
