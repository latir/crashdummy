// Fails if any package's production dependency count exceeds the budget.
// The CLIs bundle @crashdummy/core and @crashdummy/shared, so their runtime deps must also be
// listed in each CLI that inlines them.
import { readFileSync } from 'node:fs';

const MAX = 5;
const pkgs = [
  'packages/cli/package.json',
  'packages/core/package.json',
  'packages/docs/package.json',
  'packages/shared/package.json',
];
let failed = false;
for (const file of pkgs) {
  const deps = Object.keys(JSON.parse(readFileSync(file, 'utf8')).dependencies ?? {});
  const ok = deps.length <= MAX;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${file}: ${deps.length}/${MAX} production dependencies`);
  if (!ok) failed = true;
}
process.exit(failed ? 1 : 0);
