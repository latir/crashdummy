#!/usr/bin/env node
/**
 * Speed budget for crashdummy-docs (spec §10, §11 row 5): the built bin, spawned with `node` so
 * Node startup counts, must finish in under 300 ms (median of runs) on
 *
 * - `10 agent files`: a generated git repo with 10 agent files across the harnesses, a
 *   package.json and some TS source, so every check has work to do;
 * - `this repo`: the crashdummy repo itself.
 *
 * Extra targets can be passed as paths (`node bench/docs.mjs ../some-repo`): they are timed and
 * printed, but only the two above are held to the budget.
 *
 * `--phases` runs the bin with `CRASHDUMMY_DOCS_TIMING=1` and prints the median self time of each
 * phase (walk, git, discovery, file reads, each check, score, format) per target. `--record`
 * implies it and appends one JSON line per target to `bench/docs-history.jsonl`: date, commit,
 * machine, the target's own commit, the median wall time and the phase medians (CD-35).
 *
 *   pnpm build && node bench/docs.mjs [--runs 11] [--phases] [--record] [path ...]
 */
import { spawnSync } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { cpus, platform, release, tmpdir, totalmem } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const BUDGET_MS = 300;
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const bin = join(repo, 'packages/docs/dist/cli.js');

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    runs: { type: 'string', default: '11' },
    phases: { type: 'boolean', default: false },
    record: { type: 'boolean', default: false },
  },
});
const runs = Number(values.runs);
const phases = values.phases || values.record;
const history = join(repo, 'bench/docs-history.jsonl');

/** A small repo with 10 agent files that reference paths, scripts and symbols. */
function tenAgentFiles() {
  const root = mkdtempSync(join(tmpdir(), 'crashdummy-docs-bench-'));
  const files = {
    'package.json': JSON.stringify({ name: 'bench', scripts: { build: 'tsc', test: 'vitest' } }),
    'src/config.ts': 'export function loadConfig() {\n  return {};\n}\n',
    'src/server.ts':
      "import { loadConfig } from './config.js';\nexport const start = () => loadConfig();\n",
    'AGENTS.md': section(
      'Project',
      'Run `pnpm build` and `pnpm run test`. Config: `src/config.ts`.',
    ),
    'CLAUDE.md': `@AGENTS.md\n\n${section('Claude', 'Call `loadConfig()` from `src/server.ts`.')}`,
    'GEMINI.md': section('Gemini', 'See [the config](src/config.ts) and `src/missing.ts`.'),
    '.github/copilot-instructions.md': section('Copilot', 'Use `npm run build` before `npm test`.'),
    '.claude/rules/testing.md': section(
      'Testing',
      'Write a failing test first, then fix the cause.',
    ),
    '.claude/rules/api.md': `---\npaths: src/**\n---\n${section('API', 'Keep handlers small.')}`,
    '.claude/skills/release/SKILL.md': `---\nname: release\ndescription: Cut a release.\n---\n${section('Release', 'Run `pnpm build`.')}`,
    '.claude/skills/review/SKILL.md': `---\nname: review\ndescription: Review a change.\n---\n${section('Review', 'Read the diff.')}`,
    '.cursor/rules/style.mdc': `---\nalwaysApply: true\n---\n${section('Style', 'Prefer small functions.')}`,
    '.cursor/rules/ts.mdc': `---\nglobs: src/**/*.ts\n---\n${section('TypeScript', 'Use strict mode.')}`,
  };
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  spawnSync('git', ['init', '-q'], { cwd: root });
  return root;
}

function section(title, body) {
  const lines = Array.from({ length: 12 }, (_, i) => `- ${body} Rule ${i + 1} for ${title}.`);
  return `# ${title}\n\n${lines.join('\n')}\n`;
}

const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

/**
 * `runs` runs of the bin on `target`: median wall time in ms and, with `--phases`, the median of
 * each phase and of the in-process total, from the timing line the bin writes to stderr. Null
 * when a run fails.
 */
function time(target) {
  const ms = [];
  const timings = [];
  const env = phases ? { ...process.env, CRASHDUMMY_DOCS_TIMING: '1' } : process.env;
  for (let i = 0; i < runs; i++) {
    const start = process.hrtime.bigint();
    const r = spawnSync(process.execPath, [bin, target, '--format', 'json'], {
      env,
      stdio: ['ignore', 'ignore', phases ? 'pipe' : 'ignore'],
      encoding: 'utf8',
      maxBuffer: 1 << 26,
    });
    const elapsed = Number(process.hrtime.bigint() - start) / 1e6;
    if (r.status !== 0) return null;
    ms.push(elapsed);
    if (phases) timings.push(JSON.parse(r.stderr.trim().split('\n').at(-1)).timing);
  }
  if (!phases) return { median: median(ms) };
  const names = [...new Set(timings.flatMap((t) => Object.keys(t.phases)))];
  const round = (x) => Math.round(x * 10) / 10;
  return {
    median: median(ms),
    inProcess: round(median(timings.map((t) => t.totalMs))),
    counts: {
      paths: timings[0].paths,
      agentFiles: timings[0].agentFiles,
      filesRead: timings[0].filesRead,
    },
    phases: Object.fromEntries(
      names.map((n) => [n, round(median(timings.map((t) => t.phases[n]?.ms ?? 0)))]),
    ),
  };
}

function git(args, cwd) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : null;
}

/** What a history line needs to be compared with another: the machine and the code measured. */
function context() {
  const dirty = git(['status', '--porcelain', '--untracked-files=no'], repo);
  return {
    date: new Date().toISOString().slice(0, 10),
    commit: `${git(['rev-parse', '--short=12', 'HEAD'], repo)}${dirty ? '+dirty' : ''}`,
    machine: {
      cpu: cpus()[0]?.model.trim() ?? 'unknown',
      cores: cpus().length,
      memoryGb: Math.round(totalmem() / 2 ** 30),
      os: `${platform()} ${release()}`,
      node: process.version,
    },
  };
}

const generated = tenAgentFiles();
let over = 0;
try {
  const targets = [
    ['10 agent files', generated, true],
    ['this repo', repo, true],
    ...positionals.map((p) => [basename(resolve(p)), resolve(p), false]),
  ];
  console.log(`crashdummy-docs bench: median of ${runs} runs, node startup included`);
  const ctx = values.record ? context() : null;
  for (const [name, target, budgeted] of targets) {
    const result = time(target);
    if (result === null) {
      console.log(`  ${name.padEnd(16)} FAILED (non-zero exit)`);
      over++;
      continue;
    }
    const { median: ms } = result;
    const verdict = !budgeted ? '' : ms < BUDGET_MS ? 'ok' : `OVER ${BUDGET_MS} ms`;
    if (budgeted && ms >= BUDGET_MS) over++;
    console.log(`  ${name.padEnd(16)} ${ms.toFixed(0).padStart(5)} ms  ${verdict}`);
    if (result.phases) {
      const startup = ms - result.inProcess;
      console.log(`    ${'node startup + load'.padEnd(38)} ${startup.toFixed(0).padStart(5)} ms`);
      for (const [phase, p] of Object.entries(result.phases)) {
        console.log(`    ${phase.padEnd(38)} ${p.toFixed(0).padStart(5)} ms`);
      }
    }
    if (ctx) {
      const line = {
        ...ctx,
        target: name,
        targetCommit: git(['rev-parse', 'HEAD'], target),
        budgeted,
        runs,
        medianMs: Math.round(ms),
        inProcessMs: result.inProcess,
        counts: result.counts,
        phases: result.phases,
      };
      appendFileSync(history, `${JSON.stringify(line)}\n`);
    }
  }
} finally {
  rmSync(generated, { recursive: true, force: true });
}
process.exit(over === 0 ? 0 : 1);
