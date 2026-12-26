/**
 * Discovery (spec §3): walk the report root, match paths against the harness registry, follow
 * `@path` imports and relative markdown links, and give each agent file one load type, the most
 * expensive across the harnesses that read it (spec §4). Reads only: it never writes.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync, realpathSync, statSync, type Dirent } from 'node:fs';
import { isAbsolute, join, posix, relative, sep } from 'node:path';
import { readFrontmatter, type Frontmatter } from './frontmatter.js';
import { findImports, markdownLinkTargets } from './references.js';
import { realPaths } from './aliases.js';
import {
  REGISTRY,
  applyEntry,
  entryClaims,
  entryMatches,
  readsMdcLinks,
  type RegistryEntry,
} from './registry.js';
import { moreExpensive, type AgentFile, type LoadType } from './report.js';
import { estimateTokens } from './tokens.js';

/** Directory names discovery does not enter, at any depth outside `HARNESS_DIRS` (spec §3). */
export const SKIP_DIRS: ReadonlySet<string> = new Set([
  '.git',
  'node_modules',
  'dist',
  'build',
  'coverage',
  'fixtures',
]);
/** Skipped even inside harness config directories. */
export const ALWAYS_SKIP_DIRS: ReadonlySet<string> = new Set(['.git', 'node_modules']);
/**
 * Harness config directories, at any depth: inside them only `ALWAYS_SKIP_DIRS` apply, so a
 * skill named `build` is still found.
 */
export const HARNESS_DIRS: ReadonlySet<string> = new Set([
  '.agents',
  '.claude',
  '.cursor',
  '.github',
  '.opencode',
  '.windsurf',
]);
/** Committed fixture files carry this suffix and are never agent files (ADR 0005). */
export const SKIP_SUFFIX = '.fixture';

/** `@path` imports are followed this many levels deep (spec §3). */
export const MAX_IMPORT_DEPTH = 4;

/**
 * Runs `git` with `args` in `cwd` and returns stdout, or null when git is missing or fails
 * (for example outside a repository). Injected in tests.
 */
export type GitRunner = (args: readonly string[], cwd: string) => string | null;

/** Shell out to the `git` binary on the path; no git library. */
export const runGit: GitRunner = (args, cwd) => {
  const r = spawnSync('git', [...args], {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
    maxBuffer: 256 * 1024 * 1024,
  });
  return r.error || r.status !== 0 ? null : r.stdout;
};

export interface DiscoverOptions {
  /** How to run git. Default: the `git` binary on the path. */
  git?: GitRunner;
  /**
   * `walk(root, options)`, when the caller already has it, so the tree is walked once for
   * discovery and the checks (one `git ls-files`, one ignore set).
   */
  paths?: readonly string[];
  /**
   * Lists a directory (absolute path) with file types, for the walk; the CLI passes a cache it
   * shares with the checks (CD-44). Default: `readdirSync(dir, { withFileTypes: true })`. The
   * walk sorts the returned array in place.
   */
  readdir?: (dir: string) => Dirent[];
}

/** `readdirSync` with file types: the default directory lister. */
export const listDir = (dir: string): Dirent[] => readdirSync(dir, { withFileTypes: true });

/** Paths git reports as ignored under `root`, relative to it. Directories end with `/`. */
function gitIgnored(root: string, git: GitRunner): ReadonlySet<string> {
  const out = git(
    ['ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--directory'],
    root,
  );
  if (out === null) return new Set();
  // `./` would mean the root itself is ignored: it was asked for explicitly, so it is audited.
  return new Set(out.split('\0').filter((p) => p !== '' && p !== './'));
}

/**
 * Every file under `root` that discovery may consider, relative to it, sorted per directory.
 *
 * Symlinks (spec §3): a symlinked file or directory is followed when its real path is inside the
 * root, and its files keep the path through the link (`.claude/skills/x/SKILL.md`). A symlinked
 * directory is not followed into a loop (its real path holds a directory being walked), into
 * `.git` or `node_modules`, or when git ignores the link or its real path. git lists a symlink
 * as one entry, never its target's contents, so ignored paths are looked up by real path.
 */
export function walk(root: string, options: DiscoverOptions = {}): string[] {
  const ignored = gitIgnored(root, options.git ?? runGit);
  const readdir = options.readdir ?? listDir;
  const realRoot = realpathSync(root);
  const files: string[] = [];
  /** Whether git ignores the real root-relative path `real` or a directory above it. */
  const ignoredReal = (real: string, dir: boolean): boolean => {
    if (ignored.has(dir ? `${real}/` : real)) return true;
    for (let at = real.indexOf('/'); at !== -1; at = real.indexOf('/', at + 1)) {
      if (ignored.has(real.slice(0, at + 1))) return true;
    }
    return false;
  };
  /**
   * Real directories (root-relative) that a followed symlink was entered from, outermost first.
   * Every directory being walked is one of them, below one of them, or below the current one,
   * so a link whose target holds any of them, or the current directory, would loop.
   */
  const followedFrom: string[] = [];
  const holds = (target: string, dir: string) => dir === target || dir.startsWith(`${target}/`);
  /** `rel`: the path walked; `real`: its real path, root-relative (what git sees). */
  const visit = (rel: string, real: string, inHarnessDir: boolean) => {
    const entries = readdir(rel === '' ? root : join(root, rel));
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of entries) {
      const path = rel === '' ? entry.name : `${rel}/${entry.name}`;
      const gitPath = real === '' ? entry.name : `${real}/${entry.name}`;
      if (entry.isSymbolicLink()) {
        // git lists a link as a file entry, whatever it points to.
        if (ignored.has(gitPath) || ignored.has(`${gitPath}/`)) continue;
        let target: string;
        let stat;
        try {
          target = relative(realRoot, realpathSync(join(root, path)));
          stat = statSync(join(root, path));
        } catch {
          continue; // a broken link
        }
        if (target === '' || target.startsWith('..') || isAbsolute(target)) continue;
        target = target.split(sep).join('/');
        if (stat.isFile()) {
          if (!entry.name.endsWith(SKIP_SUFFIX) && !ignoredReal(target, false)) files.push(path);
          continue;
        }
        if (!stat.isDirectory()) continue;
        const skipped =
          ALWAYS_SKIP_DIRS.has(entry.name) ||
          (!inHarnessDir && SKIP_DIRS.has(entry.name)) ||
          target.split('/').some((s) => ALWAYS_SKIP_DIRS.has(s)) ||
          holds(target, real) ||
          followedFrom.some((dir) => holds(target, dir)) ||
          ignoredReal(target, true);
        if (!skipped) {
          followedFrom.push(real);
          visit(path, target, inHarnessDir || HARNESS_DIRS.has(entry.name));
          followedFrom.pop();
        }
      } else if (entry.isDirectory()) {
        const skipped =
          ALWAYS_SKIP_DIRS.has(entry.name) || (!inHarnessDir && SKIP_DIRS.has(entry.name));
        if (!skipped && !ignored.has(`${gitPath}/`)) {
          visit(path, gitPath, inHarnessDir || HARNESS_DIRS.has(entry.name));
        }
      } else if (entry.isFile() && !entry.name.endsWith(SKIP_SUFFIX) && !ignored.has(gitPath)) {
        files.push(path);
      }
    }
  };
  visit('', '', false);
  return files;
}

interface Found {
  load: LoadType;
  harnesses: Set<string>;
  provisional: boolean;
  descriptionLoad?: 'always' | 'conditional';
  description?: string;
}

/** Files whose text can hold references: markdown and the legacy single-file rules. */
export function isMarkdownLike(path: string): boolean {
  return /\.(md|mdc|markdown)$/i.test(path) || /(^|\/)\.(cursorrules|windsurfrules)$/.test(path);
}

/** Text, not binary: no NUL character. Only text files are searched for references. */
function isText(content: string): boolean {
  return !content.includes('\0');
}

/** Find the agent files under `root`. Paths are relative to it, with forward slashes. */
export function discover(root: string, options: DiscoverOptions = {}): AgentFile[] {
  const files = options.paths ?? walk(root, options);
  const known = new Set(files);
  const isFile = (path: string) => known.has(path);
  const real = realPaths(root);
  /**
   * A relative reference from `from`, root-relative, or null when outside the root. A file
   * reached through a symlinked directory resolves it from its real path, as the file system
   * does (`../../docs/x.md` from a linked skill), null included when that leaves the root. The
   * path next to the link is used only when it is the same real file (`references/a.md`), so the
   * skill's own files keep their skill path.
   */
  const resolveRef = (from: string, target: string): string | null => {
    const realFrom = real(from);
    if (realFrom === from) return resolveRelative(from, target);
    const physical = resolveRelative(realFrom, target);
    if (physical === null) return null;
    const lexical = resolveRelative(from, target);
    if (lexical !== null && isFile(lexical) && real(lexical) === real(physical)) return lexical;
    return physical;
  };

  const texts = new Map<string, string>();
  const text = (path: string): string => {
    let t = texts.get(path);
    if (t === undefined) texts.set(path, (t = readFileSync(join(root, path), 'utf8')));
    return t;
  };
  const frontmatter = (path: string): Frontmatter =>
    isMarkdownLike(path) ? readFrontmatter(text(path)) : {};

  const found = new Map<string, Found>();
  const merge = (
    path: string,
    load: LoadType,
    harnesses: Iterable<string>,
    provisional: boolean,
  ) => {
    const f = found.get(path);
    if (!f) {
      found.set(path, { load, harnesses: new Set(harnesses), provisional });
      return;
    }
    f.load = moreExpensive(f.load, load);
    for (const h of harnesses) f.harnesses.add(h);
    f.provisional ||= provisional;
  };

  // 1. Registry matches.
  for (const path of files) {
    for (const entry of REGISTRY) {
      // Claimed before read: an unclaimed file is never read, so it cannot stop the run.
      if (!entryMatches(entry, path) || !entryClaims(entry, path, isFile)) continue;
      const hit = applyEntry(entry, path, frontmatter(path), isFile, text(path), files);
      if (!hit) continue;
      merge(path, hit.load, [entry.id], entry.provisional === true || hit.provisional === true);
      if (hit.description !== undefined) {
        const f = found.get(path)!;
        f.description = hit.description;
        if (hit.descriptionLoad) {
          f.descriptionLoad = f.descriptionLoad
            ? (moreExpensive(f.descriptionLoad, hit.descriptionLoad) as 'always' | 'conditional')
            : hit.descriptionLoad;
        }
      }
    }
  }

  // 2. `@path` imports. The import graph: edges from each text file's imports, any extension.
  const edges = new Map<string, string[]>();
  const importsOf = (from: string): string[] => {
    let out = edges.get(from);
    if (out !== undefined) return out;
    out = [];
    if (isText(text(from))) {
      for (const candidates of findImports(text(from))) {
        const target = candidates
          .map((c) => resolveImport(root, from, c, resolveRef))
          .find((p): p is string => p !== null && isFile(p));
        if (target !== undefined && !out.includes(target)) out.push(target);
      }
    }
    edges.set(from, out);
    return out;
  };
  // Each registry match whose entry follows imports is a seed. A breadth-first walk from it
  // gives every file within 4 imports the seed's own registry load, harnesses and provisional
  // flag. Seeds are read as values before any merge, so results do not depend on path order.
  const importers = REGISTRY.filter((e) => e.imports).map((e: RegistryEntry) => e.id);
  const seeds = Array.from(found, ([path, f]) => ({
    path,
    load: f.load,
    via: importers.filter((id) => f.harnesses.has(id)),
    provisional: f.provisional,
  })).filter((s) => s.via.length > 0);
  const imported = new Set<string>();
  for (const seed of seeds) {
    const seen = new Set([seed.path]);
    let frontier = [seed.path];
    for (let depth = 1; depth <= MAX_IMPORT_DEPTH && frontier.length > 0; depth++) {
      const next: string[] = [];
      for (const from of frontier) {
        for (const target of importsOf(from)) {
          if (seen.has(target)) continue;
          seen.add(target);
          next.push(target);
          imported.add(target);
          merge(target, seed.load, seed.via, seed.provisional);
        }
      }
      frontier = next;
    }
  }

  // 3. Relative markdown links: on-demand, one level, never out of the root. Each linking
  // file passes on its harnesses and provisional flag as they were before any link. A Cursor
  // rule's `mdc:` links are the same, read from the root (spec §3).
  const linkers = Array.from(found, ([path, f]) => ({
    path,
    harnesses: [...f.harnesses],
    provisional: f.provisional,
  })).filter((l) => (isMarkdownLike(l.path) || imported.has(l.path)) && isText(text(l.path)));
  for (const { path, harnesses, provisional } of linkers) {
    const links = markdownLinkTargets(text(path));
    const targets = links.relative.map((link) => resolveRef(path, link));
    // One at a time: spreading a huge list into `push` overflows the argument limit.
    if (readsMdcLinks(path)) for (const t of links.mdc) targets.push(t);
    for (const target of targets) {
      if (target !== null && target !== path && isFile(target)) {
        merge(target, 'on-demand', harnesses, provisional);
      }
    }
  }

  return [...found]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([path, f]) => {
      const file: AgentFile = {
        path,
        harnesses: [...f.harnesses].sort(),
        load: f.load,
        bytes: statSync(join(root, path)).size,
        tokens: estimateTokens(text(path)),
      };
      if (f.description !== undefined) file.descriptionTokens = estimateTokens(f.description);
      if (f.descriptionLoad) file.descriptionLoad = f.descriptionLoad;
      if (f.provisional) file.provisional = true;
      return file;
    });
}

/** `target` relative to the file `from`, as a root-relative path, or null when outside the root. */
function resolveRelative(from: string, target: string): string | null {
  const path = posix.normalize(posix.join(posix.dirname(from), target));
  return path === '..' || path.startsWith('../') || posix.isAbsolute(path) ? null : path;
}

/** An `@path` import as a root-relative path, or null (home paths, outside the root). */
function resolveImport(
  root: string,
  from: string,
  target: string,
  resolveRef: (from: string, target: string) => string | null,
): string | null {
  if (target.startsWith('~')) return null;
  if (isAbsolute(target)) {
    const rel = relative(root, target);
    if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) return null;
    return rel.split(sep).join('/');
  }
  return resolveRef(from, target);
}
