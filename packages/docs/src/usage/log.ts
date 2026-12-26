/**
 * The access log (spec §15, ADR 0007): the only module in this package that writes. One log per
 * repository, in the user's cache directory, never inside the repository. A line holds a path the
 * audit itself found, a date and the agent tool's name, and nothing else.
 */
import { createHash } from 'node:crypto';
import { appendFileSync, mkdirSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { GitRunner } from '../discover.js';

export const HARNESS = 'claude-code';
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** One open: which file, on which day (UTC), by which agent tool. */
export interface Access {
  v: 1;
  /** Relative to the repository's top directory, with forward slashes. */
  file: string;
  date: string;
  harness: string;
}

export const dateOf = (now: Date): string => now.toISOString().slice(0, 10);

export function isDate(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    DATE.test(value) &&
    !Number.isNaN(Date.parse(value)) &&
    dateOf(new Date(value)) === value
  );
}

export interface Repo {
  /** The working tree's top directory (real path): logged paths are relative to it. */
  top: string;
  /** What the log is named after: the main checkout, so git worktrees share one log. */
  key: string;
}

export function repoOf(dir: string, git: GitRunner): Repo {
  const at = realpathSync(dir);
  const out = git(['rev-parse', '--show-toplevel', '--git-common-dir'], at);
  const [top, common] = out?.split('\n') ?? [];
  if (!top || !common) return { top: at, key: at };
  const real = realpathSync(top);
  const gitDir = resolve(at, common);
  const key = /[\\/]\.git$/.test(gitDir) ? realpathSync(dirname(gitDir)) : real;
  return { top: real, key };
}

/** Whether `path` is `dir` or below it. */
export function isInside(dir: string, path: string): boolean {
  const rel = relative(dir, path);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

/** `path` with its existing part resolved through symlinks. */
function realish(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    const parent = dirname(path);
    return parent === path ? path : join(realish(parent), relative(parent, path));
  }
}

function cacheDir(env: NodeJS.ProcessEnv): string {
  if (env.CRASHDUMMY_DOCS_USAGE_DIR) return resolve(env.CRASHDUMMY_DOCS_USAGE_DIR);
  const home = env.HOME || homedir();
  const base =
    process.platform === 'darwin'
      ? join(home, 'Library', 'Caches')
      : process.platform === 'win32'
        ? env.LOCALAPPDATA || join(home, 'AppData', 'Local')
        : env.XDG_CACHE_HOME || join(home, '.cache');
  return join(base, 'crashdummy-docs');
}

/** The repository's log file. Throws when it would sit inside the repository. */
export function logPath(repo: Repo, env: NodeJS.ProcessEnv): string {
  const name = `${createHash('sha256').update(repo.key).digest('hex').slice(0, 16)}.jsonl`;
  const path = join(cacheDir(env), name);
  const real = realish(path);
  if (isInside(repo.top, real) || isInside(repo.key, real)) {
    throw new Error('the usage log would be inside the repository');
  }
  return path;
}

/** Every well-formed line of the log. A missing log is empty; a bad line is skipped, unseen. */
export function readLog(path: string): Access[] {
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  const out: Access[] = [];
  for (const line of text.split('\n')) {
    try {
      const { v, file, date, harness } = JSON.parse(line) as Partial<Access>;
      if (v !== 1 || typeof file !== 'string' || !isDate(date) || typeof harness !== 'string') {
        continue;
      }
      out.push({ v, file, date, harness });
    } catch {
      // not JSON: skipped, and never printed
    }
  }
  return out;
}

/** Append the opens the log does not hold yet. Returns how many were added. */
export function appendLog(path: string, accesses: readonly Access[]): number {
  const id = (a: Access) => JSON.stringify([a.file, a.date, a.harness]);
  const seen = new Set(readLog(path).map(id));
  let lines = '';
  let added = 0;
  for (const { file, date, harness } of accesses) {
    const access: Access = { v: 1, file, date, harness };
    if (seen.has(id(access))) continue;
    seen.add(id(access));
    lines += `${JSON.stringify(access)}\n`;
    added++;
  }
  if (added > 0) {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    appendFileSync(path, lines, { mode: 0o600 });
  }
  return added;
}
