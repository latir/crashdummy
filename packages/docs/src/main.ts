import { existsSync, readFileSync, realpathSync, statSync, type Dirent } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { performance } from 'node:perf_hooks';
import { parseArgs } from 'node:util';
import { REPORT_FORMATS, formatReport, type ReportFormat } from './format.js';
import {
  discover,
  listDir,
  runGit,
  walk,
  type DiscoverOptions,
  type GitRunner,
} from './discover.js';
import { namedChecks } from './checks/index.js';
import type { Check, CheckContext } from './checks/context.js';
import { aliasesOf, realPaths } from './aliases.js';
import { buildReport, type CheckFinding } from './report.js';
import { createTimer, noTimer, type Timer } from './timing.js';
import { HOOKS_HELP } from './usage/hooks.js';
import { importHistory } from './usage/import.js';
import { inventoryOf } from './usage/inventory.js';
import { dateOf, isInside, logPath, readLog, repoOf } from './usage/log.js';
import { record } from './usage/record.js';
import { usageOf } from './usage/summary.js';

/** Everything the CLI touches outside itself, so tests can run it without a process. */
export interface Io {
  cwd: string;
  /** How to run git for ignored paths. Default: the `git` binary on the path. */
  git?: GitRunner;
  /** ANSI colour in pretty output: the CLI sets it on a TTY without `NO_COLOR`. Default off. */
  color?: boolean;
  /**
   * Phase timings for benchmarks (CD-35): after the report, one JSON line on stderr. The CLI
   * sets it from `CRASHDUMMY_DOCS_TIMING=1`. Default off: the report is the same either way.
   */
  timing?: boolean;
  /** All of standard input, for `record` and `import`. */
  stdin?: () => string;
  /** Default: `process.env`. */
  env?: NodeJS.ProcessEnv;
  /** Default: the clock. Only usage depends on it. */
  now?: () => Date;
  stdout(text: string): void;
  stderr(text: string): void;
}

export const EXIT = { ok: 0, error: 3 } as const;

const HELP = `crashdummy-docs: audits agent-facing text and reports what is stale, duplicated or costing context.
It only reports: it never edits or deletes anything.

Usage
  crashdummy-docs [path] [options]
  crashdummy-docs hooks              print the Claude Code settings that record opens
  crashdummy-docs record             the hook command: reads one hook event on stdin
  crashdummy-docs import [path]      add history lines from stdin to the usage log

Options
  --format <pretty|agent|json>     output format (default pretty)
  --usage                          add what Claude Code was recorded opening here
  --help, --version

Token counts are estimates: characters / 4 (~ in pretty and agent output).

Usage is opt-in and stays on this machine. record and import are the only commands that write,
and they write only the log in your user cache directory, never in your repository.

Exit codes: 0 report printed, 3 tool error.
`;

function version(): string {
  const url = new URL('../package.json', import.meta.url);
  return (JSON.parse(readFileSync(url, 'utf8')) as { version: string }).version;
}

class UsageError extends Error {
  override name = 'UsageError';
}

/** Run the CLI. Resolves to the exit code. Never throws: failures are exit code 3. */
export async function run(argv: readonly string[], io: Io): Promise<number> {
  try {
    return dispatch(argv, io);
  } catch (error) {
    if (error instanceof UsageError) {
      io.stderr(`crashdummy-docs: ${error.message}\n`);
    } else {
      const message = error instanceof Error ? (error.stack ?? error.message) : String(error);
      io.stderr(`crashdummy-docs: unexpected error\n${message}\n`);
    }
    return EXIT.error;
  }
}

/**
 * Run every check once over the discovered files; findings sorted by file, line, rule (spec §2).
 * The context's cached reader is shared with the score (spec §8), so no file is read twice.
 */
function runChecks(
  ctx: CheckContext,
  checks: readonly [name: string, check: Check][],
  timer: Timer,
): CheckFinding[] {
  const cmp = (a: string | number, b: string | number) => (a < b ? -1 : a > b ? 1 : 0);
  return checks
    .flatMap(([name, check]) => timer.phase(name, () => check(ctx)))
    .sort(
      (a, b) =>
        cmp(a.file, b.file) ||
        cmp(a.line ?? 0, b.line ?? 0) ||
        cmp(a.rule, b.rule) ||
        cmp(a.ref ?? '', b.ref ?? '') ||
        cmp(a.message, b.message),
    );
}

function directory(io: Io, root: string): string {
  const abs = resolve(io.cwd, root);
  if (!existsSync(abs) || !statSync(abs).isDirectory()) {
    throw new UsageError(`not a directory: ${root}`);
  }
  return abs;
}

function runImport(args: readonly string[], io: Io): number {
  if (args.length > 1) throw new UsageError('expected one path. See --help.');
  const git = io.git ?? runGit;
  const env = io.env ?? process.env;
  const repo = repoOf(directory(io, args[0] ?? '.'), git);
  const result = importHistory(
    io.stdin?.() ?? '',
    repo,
    inventoryOf(repo.top, git),
    env,
    dateOf(io.now?.() ?? new Date()),
  );
  const { lines, added, known, ignored } = result;
  io.stdout(
    `Imported ${added} of ${lines} lines (${known} already recorded, ${ignored} not a tracked doc or skill).\nLog: ${logPath(repo, env)}\n`,
  );
  return EXIT.ok;
}

function dispatch(argv: readonly string[], io: Io): number {
  // Before parsing: the hook command exits 0 and prints nothing, whatever it is given.
  if (argv[0] === 'record') {
    try {
      record(io.stdin?.() ?? '', {
        cwd: io.cwd,
        env: io.env ?? process.env,
        git: io.git ?? runGit,
        now: io.now?.() ?? new Date(),
      });
    } catch {
      // reading stdin failed: still silent, still 0
    }
    return EXIT.ok;
  }
  let parsed;
  try {
    parsed = parseArgs({
      args: [...argv],
      allowPositionals: true,
      options: {
        format: { type: 'string' },
        usage: { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
        version: { type: 'boolean', short: 'v' },
      },
    });
  } catch (error) {
    throw new UsageError(`${error instanceof Error ? error.message : String(error)}. See --help.`);
  }
  const { values, positionals } = parsed;

  if (values.help) {
    io.stdout(HELP);
    return EXIT.ok;
  }
  if (values.version) {
    io.stdout(`${version()}\n`);
    return EXIT.ok;
  }

  if (positionals[0] === 'hooks') {
    io.stdout(HOOKS_HELP);
    return EXIT.ok;
  }
  if (positionals[0] === 'import') return runImport(positionals.slice(1), io);

  const format = (values.format ?? 'pretty') as ReportFormat;
  if (!REPORT_FORMATS.includes(format)) {
    throw new UsageError(
      `unknown format "${values.format}" (available: ${REPORT_FORMATS.join(', ')})`,
    );
  }
  if (positionals.length > 1) {
    throw new UsageError('expected one path. See --help.');
  }

  const root = positionals[0] ?? '.';
  const abs = directory(io, root);

  // One walk (one `git ls-files`, the injected runner honoured) for discovery and the checks.
  const timer = io.timing ? createTimer() : noTimer;
  const git = io.git ?? runGit;
  // One listing per directory for the walk and the repo index of the stale checks (CD-44).
  const listings = new Map<string, Dirent[]>();
  const readdir = (dir: string): Dirent[] => {
    let entries = listings.get(dir);
    if (entries === undefined) listings.set(dir, (entries = listDir(dir)));
    return entries;
  };
  const options: DiscoverOptions = io.timing
    ? { git: (args, cwd) => timer.phase('git', () => git(args, cwd)), readdir }
    : io.git
      ? { git: io.git, readdir }
      : { readdir };
  const start = performance.now();
  const paths = timer.phase('walk', () => walk(abs, options));
  const files = timer.phase('discovery', () => discover(abs, { ...options, paths }));
  const texts = new Map<string, string>();
  const readFile = (path: string) => readFileSync(join(abs, path), 'utf8');
  const load = io.timing ? (path: string) => timer.phase('read', () => readFile(path)) : readFile;
  const ctx: CheckContext = {
    root: abs,
    files,
    read(path) {
      let text = texts.get(path);
      if (text === undefined) texts.set(path, (text = load(path)));
      return text;
    },
    readdir,
  };
  const findings = runChecks(ctx, namedChecks({ paths, timer }), timer);
  const aliases = aliasesOf(abs, files);
  const report = timer.phase('score', () => buildReport(root, files, findings, ctx.read, aliases));
  if (values.usage) {
    const repo = repoOf(abs, git);
    const below = relative(repo.top, realpathSync(abs)).split(sep).join('/');
    const real = realPaths(abs);
    const prefix = below === '' ? '' : `${below}/`;
    const atRoot = realpathSync(abs);
    const atTop = realPaths(repo.top);
    report.usage = usageOf({
      report,
      aliases,
      findings,
      real,
      locate(file) {
        if (file.startsWith(prefix)) return real(file.slice(prefix.length));
        // Read through a link elsewhere in the repository, into the folder being audited.
        const path = relative(atRoot, join(repo.top, atTop(file)));
        return isInside(atRoot, join(atRoot, path)) ? path.split(sep).join('/') : null;
      },
      read: ctx.read,
      log: readLog(logPath(repo, io.env ?? process.env)),
      now: io.now?.() ?? new Date(),
    });
  }
  const out = timer.phase('format', () =>
    formatReport(report, format, { color: io.color === true }),
  );
  io.stdout(`${out}\n`);
  if (io.timing) {
    const totalMs = Math.round((performance.now() - start) * 10) / 10;
    const counts = { paths: paths.length, agentFiles: files.length, filesRead: texts.size };
    io.stderr(`${JSON.stringify({ timing: { totalMs, ...counts, phases: timer.phases() } })}\n`);
  }
  return EXIT.ok;
}
