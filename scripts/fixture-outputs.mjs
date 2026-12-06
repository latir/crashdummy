// Runs the built crashdummy CLI over fixtures/ in each format and writes the raw output (stdout,
// stderr, then the exit code) to <outdir>, one file per run. Run it on two builds and `diff -r`
// the folders to prove a refactor changed no output.
//
//   pnpm build && node scripts/fixture-outputs.mjs /tmp/before
//   (change things) pnpm build && node scripts/fixture-outputs.mjs /tmp/after
//   diff -r /tmp/before /tmp/after
//
// Two kinds of run:
// - every file under fixtures/ with `--files` (written to <outdir>/files/...);
// - every `<name>.before.test.ts` / `<name>.after.test.ts` pair as a two-commit git repo in a temp
//   folder, checked with `--base HEAD~1`, so the integrity gates (test-removed, matcher-weakened,
//   assertions-dropped, ...) run too (written to <outdir>/pairs/...).
// Each run is captured as json, agent, pretty without colour, and pretty with colour
// (`pretty-color`). The CLI colours only a TTY, so that run preloads a module that marks stdout
// as one.
//
// Normalisation: `durationMs` in json is wall-clock time, so it is written as 0, and the temp repo
// path is written as <repo>. Git runs with fixed dates and no user or system config.
import { spawnSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = process.argv[2];
if (!out) {
  console.error('usage: node scripts/fixture-outputs.mjs <outdir>');
  process.exit(3);
}

const files = (dir) =>
  readdirSync(dir)
    .sort()
    .flatMap((f) => {
      const p = join(dir, f);
      return statSync(p).isDirectory() ? files(p) : [p];
    });

const cli = join(root, 'packages/cli/dist/cli.js');
const FORCE_TTY = 'data:text/javascript,Object.defineProperty(process.stdout,"isTTY",{value:true})';
const FORMATS = [
  { name: 'json', args: ['--format', 'json'], color: false },
  { name: 'agent', args: ['--format', 'agent'], color: false },
  { name: 'pretty', args: ['--format', 'pretty'], color: false },
  { name: 'pretty-color', args: ['--format', 'pretty'], color: true },
];

// Git with no user/system config (hooks, signing, templates) and fixed identities and dates.
const gitEnv = {
  ...process.env,
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_AUTHOR_NAME: 'fixture',
  GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
  GIT_COMMITTER_NAME: 'fixture',
  GIT_COMMITTER_EMAIL: 'fixture@example.invalid',
  GIT_AUTHOR_DATE: '2000-01-01T00:00:00Z',
  GIT_COMMITTER_DATE: '2000-01-01T00:00:00Z',
};

let count = 0;

function capture(target, args, cwd, repo) {
  for (const format of FORMATS) {
    const env = { ...gitEnv };
    if (format.color) delete env.NO_COLOR;
    else env.NO_COLOR = '1';
    const node = format.color ? ['--import', FORCE_TTY] : [];
    const run = spawnSync(process.execPath, [...node, cli, ...args, ...format.args], {
      cwd,
      encoding: 'utf8',
      env,
    });
    let text = `${run.stdout}\n--- stderr\n${run.stderr}\n--- exit ${run.status}\n`;
    text = text.replace(/"durationMs": \d+/g, '"durationMs": 0');
    if (repo) text = text.replaceAll(repo, '<repo>');
    const file = `${target}.${format.name}.txt`;
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
    count += 1;
  }
}

function git(cwd, ...args) {
  const run = spawnSync('git', args, { cwd, encoding: 'utf8', env: gitEnv });
  if (run.status !== 0) throw new Error(`git ${args.join(' ')} failed in ${cwd}:\n${run.stderr}`);
}

const all = files(join(root, 'fixtures'));

for (const abs of all) {
  const file = relative(root, abs);
  capture(join(out, 'files', file), ['--files', file], root);
}

const BEFORE = '.before.test.ts';
const tmp = mkdtempSync(join(tmpdir(), 'crashdummy-fixtures-'));
try {
  for (const [i, abs] of all.filter((f) => f.endsWith(BEFORE)).entries()) {
    const rel = relative(root, abs).slice(0, -BEFORE.length);
    const repo = join(tmp, String(i));
    // keep the fixture's folder so a path in the report says which pair it was
    const testFile = `${rel}.test.ts`;
    mkdirSync(join(repo, dirname(testFile)), { recursive: true });
    git(repo, 'init', '-q', '-b', 'main');
    const before = readFileSync(abs, 'utf8');
    // test-removed only fires while the code under test still exists: stub every relative import
    for (const [, spec] of before.matchAll(/from\s+'(\.[^']*)'/g)) {
      const stub = join(
        repo,
        dirname(testFile),
        /\.[cm]?[jt]sx?$/.test(spec) ? spec : `${spec}.ts`,
      );
      mkdirSync(dirname(stub), { recursive: true });
      writeFileSync(stub, 'export {};\n');
    }
    writeFileSync(join(repo, testFile), before);
    git(repo, 'add', '-A');
    git(repo, 'commit', '-q', '-m', 'before');
    writeFileSync(join(repo, testFile), readFileSync(join(root, `${rel}.after.test.ts`)));
    // --allow-empty: some valid pairs are unchanged on purpose
    git(repo, 'commit', '-q', '--allow-empty', '-am', 'after');
    capture(join(out, 'pairs', rel), ['--base', 'HEAD~1'], repo, repo);
  }
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

console.log(`wrote ${count} outputs to ${out}`);
