import { existsSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { REPORT_FORMATS, formatReport, type ReportFormat } from './format.js';
import { discover, walk, type DiscoverOptions, type GitRunner } from './discover.js';
import { createChecks } from './checks/index.js';
import type { Check, CheckContext } from './checks/context.js';
import { aliasesOf } from './aliases.js';
import { buildReport, type CheckFinding } from './report.js';

/** Everything the CLI touches outside itself, so tests can run it without a process. */
export interface Io {
  cwd: string;
  /** How to run git for ignored paths. Default: the `git` binary on the path. */
  git?: GitRunner;
  /** ANSI colour in pretty output: the CLI sets it on a TTY without `NO_COLOR`. Default off. */
  color?: boolean;
  stdout(text: string): void;
  stderr(text: string): void;
}

export const EXIT = { ok: 0, error: 3 } as const;

const HELP = `crashdummy-docs: audits agent-facing text and reports what is stale, duplicated or costing context.
It only reports: it never edits or deletes anything.

Usage
  crashdummy-docs [path] [options]

Options
  --format <pretty|agent|json>     output format (default pretty)
  --help, --version

Token counts are estimates: characters / 4 (~ in pretty and agent output).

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
function runChecks(ctx: CheckContext, checks: Check[]): CheckFinding[] {
  const cmp = (a: string | number, b: string | number) => (a < b ? -1 : a > b ? 1 : 0);
  return checks
    .flatMap((check) => check(ctx))
    .sort(
      (a, b) =>
        cmp(a.file, b.file) ||
        cmp(a.line ?? 0, b.line ?? 0) ||
        cmp(a.rule, b.rule) ||
        cmp(a.ref ?? '', b.ref ?? '') ||
        cmp(a.message, b.message),
    );
}

function dispatch(argv: readonly string[], io: Io): number {
  let parsed;
  try {
    parsed = parseArgs({
      args: [...argv],
      allowPositionals: true,
      options: {
        format: { type: 'string' },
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
  const abs = resolve(io.cwd, root);
  if (!existsSync(abs) || !statSync(abs).isDirectory()) {
    throw new UsageError(`not a directory: ${root}`);
  }

  // One walk (one `git ls-files`, the injected runner honoured) for discovery and the checks.
  const options: DiscoverOptions = io.git ? { git: io.git } : {};
  const paths = walk(abs, options);
  const files = discover(abs, { ...options, paths });
  const texts = new Map<string, string>();
  const ctx: CheckContext = {
    root: abs,
    files,
    read(path) {
      let text = texts.get(path);
      if (text === undefined) texts.set(path, (text = readFileSync(join(abs, path), 'utf8')));
      return text;
    },
  };
  const findings = runChecks(ctx, createChecks({ paths }));
  const report = buildReport(root, files, findings, ctx.read, aliasesOf(abs, files));
  io.stdout(`${formatReport(report, format, { color: io.color === true })}\n`);
  return EXIT.ok;
}
