import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { Pool, defaultIo, fetchCommits } from './harvest.mjs';
import { restore } from './pool-restore.mjs';

let dir;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'crashdummy-restore-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const MIT =
  'MIT License\n\nCopyright (c) 2024 Ada\n\nPermission is hereby granted, free of charge, to any person obtaining a copy of this software, to deal in the Software without restriction.\n';
const GPL = 'GNU GENERAL PUBLIC LICENSE\nVersion 3, 29 June 2007\n';
const body = (name, n = 14) =>
  `import { test, expect } from 'vitest';\n${Array.from({ length: n }, (_, i) => `// ${name} ${i}`).join('\n')}\ntest('${name}', () => { expect(1).toBe(1); });\n`;

/** A local repository to fetch from, standing in for GitHub. */
function sourceRepo(name, license, licenseFile = 'LICENSE') {
  const path = join(dir, 'remotes', name);
  mkdirSync(path, { recursive: true });
  const git = (...args) =>
    execFileSync('git', ['-c', 'user.email=a@b.c', '-c', 'user.name=t', ...args], {
      cwd: path,
      encoding: 'utf8',
    });
  const write = (file, text) => {
    mkdirSync(join(path, file, '..'), { recursive: true });
    writeFileSync(join(path, file), text);
  };
  git('init', '-q', '-b', 'main');
  git('config', 'uploadpack.allowAnySHA1InWant', 'true');
  git('config', 'uploadpack.allowFilter', 'true');
  write(licenseFile, license);
  write('src/a.test.ts', body('a'));
  write('src/keep.test.ts', body('keep'));
  write('src/old-name.test.ts', body('renamed'));
  write('src/gone.test.ts', body('gone'));
  git('add', '.');
  git('commit', '-q', '-m', 'one');
  write('src/a.test.ts', body('a-changed'));
  write('src/b.spec.ts', body('b'));
  write('src/日本語.test.ts', body('unicode'));
  write('src/c.ts', 'export const c = 1;\n');
  write('src/tiny.test.ts', 'test("x", () => {});\n');
  git('mv', 'src/old-name.test.ts', 'src/new-name.test.ts');
  git('rm', '-q', 'src/gone.test.ts');
  git('add', '.');
  git('commit', '-q', '-m', 'two\n\nCo-Authored-By: Claude <noreply@anthropic.com>');
  return { path, sha: git('rev-parse', 'HEAD').trim() };
}

const io = (remotes) => ({
  ...defaultIo,
  remote: (repo) => remotes[repo],
  gitConfig: ['protocol.file.allow=always'],
  sleep: async () => {},
});

const commit = (repo, sha, extra = {}) => ({ repo, sha, trailer: 'claude', fork: false, ...extra });

describe('restore', () => {
  test('brings back the same files the harvest kept', async () => {
    const r = sourceRepo('widgets', MIT);
    const fake = io({ 'acme/widgets': r.path });
    const pool = new Pool(join(dir, 'pool'));
    pool.append(pool.commits, commit('acme/widgets', r.sha));
    await fetchCommits(pool, { limit: 100, perRepo: 9 }, fake);
    const kept = pool.readLines(pool.candidates);
    const items = kept.map((c) => ({ poolId: c.id, repo: c.repo, sha: c.sha, path: c.path }));

    const out = join(dir, 'restored');
    const result = await restore([...items, items[0]], out, fake);

    expect(result).toEqual({ total: kept.length, restored: kept.length, failed: [] });
    const read = (root, id, side) => {
      const file = join(root, 'files', id, `${side}.txt`);
      return existsSync(file) ? readFileSync(file, 'utf8') : null;
    };
    for (const c of kept) {
      for (const side of ['before', 'after']) {
        expect(read(out, c.id, side), `${c.path} ${side}`).toBe(read(pool.dir, c.id, side));
      }
    }
    const licence = join(out, 'licenses', 'acme__widgets', r.sha.slice(0, 12), 'LICENSE');
    expect(readFileSync(licence, 'utf8')).toBe(MIT);
  });

  test('reports what it cannot restore and copies nothing without a permissive licence', async () => {
    const open = sourceRepo('open', MIT);
    const closed = sourceRepo('closed', GPL);
    const out = join(dir, 'restored');
    const result = await restore(
      [
        { poolId: 'gone', repo: 'acme/open', sha: open.sha, path: 'src/nope.test.ts' },
        { poolId: 'gpl', repo: 'acme/closed', sha: closed.sha, path: 'src/a.test.ts' },
      ],
      out,
      io({ 'acme/open': open.path, 'acme/closed': closed.path }),
    );
    expect(result.restored).toBe(0);
    expect(result.failed.map((f) => f.why)).toEqual([
      'file not found',
      'licence is not permissive (LICENSE)',
    ]);
    expect(existsSync(join(out, 'files', 'gpl'))).toBe(false);
  });

  test('does not mark a file done when its old version cannot be read', async () => {
    const r = sourceRepo('widgets', MIT);
    const oid = execFileSync('git', ['rev-parse', `${r.sha}~1:src/a.test.ts`], {
      cwd: r.path,
      encoding: 'utf8',
    }).trim();
    rmSync(join(r.path, '.git', 'objects', oid.slice(0, 2), oid.slice(2)), { force: true });

    const out = join(dir, 'restored');
    const result = await restore(
      [{ poolId: 'a', repo: 'acme/widgets', sha: r.sha, path: 'src/a.test.ts' }],
      out,
      io({ 'acme/widgets': r.path }),
    );

    expect(result.failed.map((f) => f.why)).toEqual(['old version could not be read']);
    expect(existsSync(join(out, 'files', 'a', 'after.txt'))).toBe(false);
  });
});
