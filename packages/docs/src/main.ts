import { existsSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { REPORT_FORMATS, formatReport, type ReportFormat } from './format.js';
import { discover, type GitRunner } from './discover.js';
import { buildReport } from './report.js';

/** Everything the CLI touches outside itself, so tests can run it without a process. */
export interface Io {
  cwd: string;
  /** How to run git for ignored paths. Default: the `git` binary on the path. */
  git?: GitRunner;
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

  // Discovery only so far (CD-28): findings and the score land with the check tickets.
  const report = buildReport(root, discover(abs, io.git ? { git: io.git } : {}));
  io.stdout(`${formatReport(report, format)}\n`);
  return EXIT.ok;
}
