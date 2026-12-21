#!/usr/bin/env node
/**
 * Fetches every repo of the labelled dogfood set (spec §11 row 2) at its pinned commit, so
 * `test/dogfood.test.ts` can re-run the report there. One shallow fetch per repo, into
 * `$CRASHDUMMY_DOGFOOD_DIR` (default: `<tmpdir>/crashdummy-dogfood`), never into this repo.
 * Shells out to the `git` binary. A checkout already at its commit is left as it is.
 *
 *   node packages/docs/test/dogfood/fetch.mjs
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { dogfoodDir, slugOf } from './paths.mjs';

const verdicts = JSON.parse(readFileSync(new URL('./verdicts.json', import.meta.url), 'utf8'));
const root = dogfoodDir();
mkdirSync(root, { recursive: true });

function git(args, cwd) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  return { ok: r.status === 0, out: (r.stdout ?? '').trim(), err: (r.stderr ?? '').trim() };
}

let failed = 0;
for (const { repo, commit } of verdicts.repos) {
  const dir = `${root}/${slugOf(repo)}`;
  if (existsSync(dir) && git(['rev-parse', 'HEAD'], dir).out === commit) {
    console.log(`ok       ${repo} ${commit} (cached)`);
    continue;
  }
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  git(['init', '-q'], dir);
  git(['remote', 'add', 'origin', `${repo}.git`], dir);
  let fetched = false;
  let err = '';
  // The network is retried: one flaky fetch should not fail CI.
  for (let attempt = 1; attempt <= 4 && !fetched; attempt++) {
    const r = git(['fetch', '-q', '--depth', '1', 'origin', commit], dir);
    fetched = r.ok;
    err = r.err;
  }
  if (!fetched || !git(['checkout', '-q', '--detach', 'FETCH_HEAD'], dir).ok) {
    console.error(`FAILED   ${repo} ${commit}: ${err}`);
    failed++;
    continue;
  }
  console.log(`fetched  ${repo} ${commit}`);
}
process.exit(failed === 0 ? 0 : 1);
