// Runs the built crashdummy CLI on every file under fixtures/ in each format and writes the raw
// output (stdout, then the exit code) to <outdir>, one file per fixture and format. Run it on two
// builds and `diff -r` the folders to prove a refactor changed no output.
//
//   pnpm build && node scripts/fixture-outputs.mjs /tmp/before
//   (change things) pnpm build && node scripts/fixture-outputs.mjs /tmp/after
//   diff -r /tmp/before /tmp/after
//
// The only normalisation: `durationMs` in json is wall-clock time, so it is written as 0.
import { spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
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
let count = 0;
for (const abs of files(join(root, 'fixtures'))) {
  const file = relative(root, abs);
  for (const format of ['json', 'agent', 'pretty']) {
    const run = spawnSync(process.execPath, [cli, '--files', file, '--format', format], {
      cwd: root,
      encoding: 'utf8',
      env: { ...process.env, NO_COLOR: '1' },
    });
    const target = join(out, `${file}.${format}.txt`);
    mkdirSync(dirname(target), { recursive: true });
    const stdout = run.stdout.replace(/"durationMs": \d+/g, '"durationMs": 0');
    writeFileSync(target, `${stdout}\n--- stderr\n${run.stderr}\n--- exit ${run.status}\n`);
    count += 1;
  }
}
console.log(`wrote ${count} outputs to ${out}`);
