import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync, type Dirent } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, posix } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import type { CheckContext } from '../src/checks/context.js';
import { foundAsSuffix } from '../src/checks/missing-path.js';
import { repoOf, type Repo } from '../src/checks/repo.js';
import { walk } from '../src/discover.js';

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

function repoWith(files: string[]): Repo {
  const root = mkdtempSync(join(tmpdir(), 'crashdummy-docs-suffix-'));
  dirs.push(root);
  for (const f of files) {
    mkdirSync(dirname(join(root, f)), { recursive: true });
    writeFileSync(join(root, f), '');
  }
  const ctx: CheckContext = { root, files: [], read: () => '' };
  return repoOf(ctx);
}

/** `hasSuffix` and `foundAsSuffix` as they were before CD-44: a scan of every repo path. */
const MODULE_EXTENSIONS = [
  '.ts',
  '.tsx',
  '.mts',
  '.cts',
  '.d.ts',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.json',
];
const OUTPUT_TO_SOURCE: Record<string, string[]> = {
  '.js': ['.ts', '.tsx'],
  '.jsx': ['.tsx'],
  '.mjs': ['.mts'],
  '.cjs': ['.cts'],
};
const extensionless = (name: string) => !name.slice(1).includes('.');
function moduleMatch(name: string, names: readonly string[]): boolean {
  if (extensionless(name) && names.some((n) => n.startsWith(`${name}.`))) return true;
  if (MODULE_EXTENSIONS.some((ext) => names.includes(`${name}${ext}`))) return true;
  const ext = posix.extname(name);
  const stem = name.slice(0, name.length - ext.length);
  return (OUTPUT_TO_SOURCE[ext] ?? []).some((e) => names.includes(`${stem}${e}`));
}
const scanHasSuffix = (repo: Repo, path: string) =>
  repo.paths().some((p) => p === path || p.endsWith(`/${path}`));
function scanFoundAsSuffix(repo: Repo, path: string): boolean {
  if (scanHasSuffix(repo, path)) return true;
  const name = posix.basename(path);
  const dir = posix.dirname(path) === '.' ? '' : posix.dirname(path);
  const byDir = new Map<string, string[]>();
  for (const p of repo.paths()) {
    const at = p.lastIndexOf('/');
    const parent = at === -1 ? '' : p.slice(0, at);
    if (dir !== '' && parent !== dir && !parent.endsWith(`/${dir}`)) continue;
    const names = byDir.get(parent) ?? [];
    names.push(p.slice(at + 1));
    byDir.set(parent, names);
  }
  return [...byDir.values()].some((names) => moduleMatch(name, names));
}

const TREE = [
  'src/report.ts',
  'src/fmt.tsx',
  'src/a/b/vite.config.ts',
  'src/a/b/index.d.ts',
  'pkg/x/README.md',
  'pkg/x/.env.local',
  'pkg/.eslintrc.cjs',
  'rules/lattice.json',
  'deep/one/two/three/mod.mts',
  'deep/one/two/three/cli.cts',
  'lib/name.with.dots.js',
  'fixtures/case.ts.fixture',
  'rootfile.md',
  '.env',
];

const QUERIES = [
  'report.ts',
  'src/report.ts',
  'report',
  'report.js',
  'src/report.js',
  'fmt',
  'fmt.jsx',
  'fmt.js',
  'b/vite.config',
  'a/b/vite.config',
  'vite.config.js',
  'vite',
  'b/vite',
  'c/vite',
  'index',
  'index.d',
  'x/.env',
  '.env',
  '.env.local',
  'x/.env.local',
  'pkg/.eslintrc',
  '.eslintrc',
  'lattice',
  'rules/lattice.json',
  'rules/lattice',
  'lattice.yaml',
  'two/three/mod.mjs',
  'three/cli.cjs',
  'one/three/mod',
  'name',
  'name.with',
  'lib/name.with.dots',
  'case.ts',
  'fixtures/case',
  'rootfile',
  'rootfile.md',
  'src',
  'a/b',
  'src/a',
  'b',
  'missing/file.ts',
  'x/README',
  'README.md.md',
  'deep',
  'one/two',
];

describe('repo suffix index (CD-44)', () => {
  const repo = repoWith(TREE);

  test.each(QUERIES)('hasSuffix and foundAsSuffix match the full scan: %s', (q) => {
    expect(repo.hasSuffix(q)).toBe(scanHasSuffix(repo, q));
    expect(foundAsSuffix(repo, q)).toBe(scanFoundAsSuffix(repo, q));
  });

  test('random trees and queries: the same answers as the full scan', () => {
    let seed = 7;
    const rand = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31;
      return seed % n;
    };
    const segs = ['a', 'b', 'src', 'x.y', '.env', 'mod'];
    const exts = ['', '.ts', '.js', '.d.ts', '.mjs', '.cts', '.json', '.config.ts', '.md'];
    const pathOf = (depth: number) =>
      Array.from({ length: depth }, () => segs[rand(segs.length)]).join('/') +
      exts[rand(exts.length)];
    for (let round = 0; round < 8; round++) {
      const files = [...new Set(Array.from({ length: 30 }, () => pathOf(1 + rand(4))))];
      // A file and a directory of the same name cannot both exist: keep the first.
      const kept: string[] = [];
      for (const f of files) {
        if (kept.some((k) => k.startsWith(`${f}/`) || f.startsWith(`${k}/`))) continue;
        kept.push(f);
      }
      const r = repoWith(kept);
      for (let i = 0; i < 60; i++) {
        const q = pathOf(1 + rand(3));
        expect(r.hasSuffix(q)).toBe(scanHasSuffix(r, q));
        expect(foundAsSuffix(r, q)).toBe(scanFoundAsSuffix(r, q));
      }
    }
  });
});

describe('shared directory listings (CD-44)', () => {
  test('the walk and the repo index list directories through the shared lister', () => {
    const root = mkdtempSync(join(tmpdir(), 'crashdummy-docs-listing-'));
    dirs.push(root);
    for (const f of ['AGENTS.md', 'src/a.ts', 'src/b/c.ts', 'dist/out.js', 'pkg/package.json']) {
      mkdirSync(dirname(join(root, f)), { recursive: true });
      writeFileSync(join(root, f), '');
    }
    const listed = new Map<string, number>();
    const cache = new Map<string, Dirent[]>();
    const readdir = (dir: string): Dirent[] => {
      listed.set(dir, (listed.get(dir) ?? 0) + 1);
      let entries = cache.get(dir);
      if (!entries) cache.set(dir, (entries = readdirSync(dir, { withFileTypes: true })));
      return entries;
    };
    const paths = walk(root, { git: () => null, readdir });
    expect(paths).toEqual(['AGENTS.md', 'pkg/package.json', 'src/a.ts', 'src/b/c.ts']);
    const repo = repoOf({ root, files: [], read: () => '', readdir });
    expect(repo.hasSuffix('b/c.ts')).toBe(true);
    expect(repo.hasSuffix('out.js')).toBe(true); // the repo index enters dist/, the walk does not
    expect(repo.packageJsons()).toEqual(['pkg/package.json']);
    expect(repo.exists('src/b')).toBe(true);
    // Every directory went through the lister: listed by the walk, the repo index or both.
    expect([...listed.keys()].sort()).toEqual(
      ['', 'dist', 'pkg', 'src', 'src/b'].map((d) => (d === '' ? root : join(root, d))).sort(),
    );
  });
});
