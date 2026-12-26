#!/usr/bin/env node
// Downloads again the files behind corpus/pool-items.json, for when corpus/.pool is gone. Each item
// names its repository, commit and path, so the same files come back without a new harvest.
//
//   node corpus/tools/pool-restore.mjs [--out corpus/.pool]
//
// Writes <out>/files/<poolId>/after.txt (and before.txt), and the repositories' licence texts to
// <out>/licenses/. Needs `git` and network access. It resumes where it stopped.
//
// What it downloads is untrusted and is only read as bytes, as in harvest.mjs.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defaultIo, git, rootLicense, showBlob, sourceLicenseProblem } from './harvest.mjs';
import { parseNameStatus, repoDirName, usableSource } from './lib.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

async function restoreOne(item, out, io) {
  const name = repoDirName(item.repo);
  const dir = join(out, 'repos', name);
  if (!existsSync(join(dir, 'HEAD'))) {
    mkdirSync(dir, { recursive: true });
    await git(io, dir, ['init', '-q', '--bare']);
    await git(io, dir, ['remote', 'add', 'origin', io.remote(item.repo)]);
  }
  await git(io, dir, ['fetch', '-q', '--depth=2', '--filter=blob:none', 'origin', item.sha]);
  const problem = await sourceLicenseProblem(io, dir, item.sha, item.path);
  if (problem) return problem;
  const after = await showBlob(io, dir, item.sha, item.path);
  if (after === undefined) return 'file not found';

  const license = await rootLicense(io, dir, item.sha);
  const licenseDir = join(out, 'licenses', name, item.sha.slice(0, 12));
  mkdirSync(licenseDir, { recursive: true });
  writeFileSync(join(licenseDir, license.file), license.text);

  const parents = (await git(io, dir, ['rev-list', '--parents', '-n', '1', item.sha])).stdout
    .trim()
    .split(' ')
    .slice(1);
  let before;
  if (parents.length === 1) {
    const diff = (
      await git(io, dir, [
        'diff-tree',
        '-z',
        '--root',
        '--no-commit-id',
        '--name-status',
        '-r',
        '-M',
        item.sha,
      ])
    ).stdout;
    const change = parseNameStatus(diff).find((c) => c.path === item.path);
    const oldPath = change?.oldPath ?? item.path;
    // the same rules as the harvest: an old version the licence does not cover is not copied
    if (
      change?.status !== 'A' &&
      !(await sourceLicenseProblem(io, dir, parents[0], oldPath, license.text))
    ) {
      before = await showBlob(io, dir, parents[0], oldPath);
      // without it the item would be measured as a new file, so leave it to be tried again
      if (change && before === undefined) return 'old version could not be read';
      if (before !== undefined && !usableSource(before, { minLines: 0, maxLines: 4000 }))
        before = undefined;
    }
  }
  const files = join(out, 'files', item.poolId);
  mkdirSync(files, { recursive: true });
  if (before !== undefined) writeFileSync(join(files, 'before.txt'), before);
  // written last: its presence marks the item as done
  writeFileSync(join(files, 'after.txt'), after);
  return null;
}

/** Restores every distinct file of `items`. Returns what could not be restored, and why. */
export async function restore(items, out, io = defaultIo, log = () => {}) {
  const wanted = [...new Map(items.map((i) => [i.poolId, i])).values()];
  const failed = [];
  for (const [n, item] of wanted.entries()) {
    if (existsSync(join(out, 'files', item.poolId, 'after.txt'))) continue;
    let why;
    try {
      why = await restoreOne(item, out, io);
    } catch (err) {
      why = String(err?.message ?? err).split('\n')[0];
    }
    if (why) failed.push({ poolId: item.poolId, repo: item.repo, why });
    log(`${n + 1}/${wanted.length} ${item.repo}${why ? `: ${why}` : ''}`);
  }
  return { total: wanted.length, restored: wanted.length - failed.length, failed };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const at = process.argv.indexOf('--out');
  const out = resolve(at === -1 ? join(root, 'corpus/.pool') : process.argv[at + 1]);
  const { items } = JSON.parse(readFileSync(join(root, 'corpus/pool-items.json'), 'utf8'));
  const r = await restore(items, out, defaultIo, console.log);
  // the clones are only needed while downloading
  writeFileSync(join(out, 'failed.json'), `${JSON.stringify(r.failed, null, 2)}\n`);
  writeFileSync(join(out, '.gitignore'), 'repos/\n');
  console.log(`${r.restored} of ${r.total} files restored, ${r.failed.length} failed`);
}
