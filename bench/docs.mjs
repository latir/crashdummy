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
 *   pnpm build && node bench/docs.mjs [--runs 11] [path ...]
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const BUDGET_MS = 300;
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const bin = join(repo, 'packages/docs/dist/cli.js');

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { runs: { type: 'string', default: '11' } },
});
const runs = Number(values.runs);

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

/** Median wall time of `runs` runs of the bin on `target`, in ms; null when a run fails. */
function time(target) {
  const ms = [];
  for (let i = 0; i < runs; i++) {
    const start = process.hrtime.bigint();
    const r = spawnSync(process.execPath, [bin, target, '--format', 'json'], { stdio: 'ignore' });
    const elapsed = Number(process.hrtime.bigint() - start) / 1e6;
    if (r.status !== 0) return null;
    ms.push(elapsed);
  }
  ms.sort((a, b) => a - b);
  return ms[Math.floor(ms.length / 2)];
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
  for (const [name, target, budgeted] of targets) {
    const median = time(target);
    if (median === null) {
      console.log(`  ${name.padEnd(16)} FAILED (non-zero exit)`);
      over++;
      continue;
    }
    const verdict = !budgeted ? '' : median < BUDGET_MS ? 'ok' : `OVER ${BUDGET_MS} ms`;
    if (budgeted && median >= BUDGET_MS) over++;
    console.log(`  ${name.padEnd(16)} ${median.toFixed(0).padStart(5)} ms  ${verdict}`);
  }
} finally {
  rmSync(generated, { recursive: true, force: true });
}
process.exit(over === 0 ? 0 : 1);
