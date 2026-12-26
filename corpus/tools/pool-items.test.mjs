import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as core from '../../packages/core/src/index.js';
import { gather, hunksFor, itemId, selectItems, usedBatches } from './pool-items.mjs';

const cand = (id, repo) => ({ id, repo, path: `${id}.test.ts`, sha: 's', hasBefore: false });
const found = (rule, c, testId = 't') => ({ rule, cand: c, testId, message: 'm', side: 'after' });
const R = 'oracle/weak-matcher';
const T = 'integrity/test-removed';

describe('selectItems', () => {
  const many = Array.from({ length: 30 }, (_, i) => cand(`c${i}`, `o/r${i % 5}`));

  it('takes an equal number of decoys, and none for test-removed', () => {
    const items = selectItems({
      findings: [
        ...many.slice(0, 10).map((c) => found(R, c)),
        ...many.slice(0, 6).map((c) => found(T, c)),
      ],
      decoys: many.slice(10).map((c) => found(R, c, 'd')),
      perRepo: 99,
    });
    const count = (kind, rule) => items.filter((i) => i.kind === kind && i.rule === rule).length;
    expect(count('finding', R)).toBe(10);
    expect(count('decoy', R)).toBe(10);
    expect(count('finding', T)).toBe(6);
    expect(count('decoy', T)).toBe(0);
  });

  it('caps findings per repository and per file', () => {
    const sameRepo = Array.from({ length: 8 }, (_, i) => cand(`x${i}`, 'o/same'));
    const items = selectItems({
      findings: sameRepo.map((c) => found(R, c)),
      decoys: [],
      perRepo: 3,
    });
    expect(items).toHaveLength(3);
    const file = cand('f', 'o/f');
    const items2 = selectItems({
      findings: ['a', 'b', 'c', 'd'].map((t) => found(R, file, t)),
      decoys: [],
      perFile: 2,
      perRepo: 99,
    });
    expect(items2).toHaveLength(2);
  });

  it('stops at the per-rule limit', () => {
    const items = selectItems({
      findings: many.map((c) => found(R, c)),
      decoys: [],
      perRule: 7,
      perRepo: 99,
    });
    expect(items).toHaveLength(7);
  });

  it('is the same every time for a seed, and different for another', () => {
    const args = { findings: many.map((c) => found(R, c)), decoys: [], perRule: 9, perRepo: 99 };
    const a = selectItems(args).map((i) => i.id);
    expect(selectItems(args).map((i) => i.id)).toEqual(a);
    expect(selectItems({ ...args, seed: 'other' }).map((i) => i.id)).not.toEqual(a);
  });

  it('does not use a decoy that is also a finding, and skips candidates it is told to', () => {
    const c = cand('same', 'o/r');
    const items = selectItems({
      findings: [found(R, c, 't')],
      decoys: [found(R, c, 't'), found(R, cand('other', 'o/q'), 'd')],
      perRepo: 99,
    });
    const decoy = items.find((i) => i.kind === 'decoy');
    expect(decoy.cand.id).toBe('other');
    const skipped = selectItems({
      findings: [found(R, c, 't')],
      decoys: [],
      skip: new Set(['same']),
    });
    expect(skipped).toEqual([]);
  });

  it('gives each item a stable id that does not reveal its kind', () => {
    const [a] = selectItems({ findings: [found(R, cand('c1', 'o/r'))], decoys: [] });
    expect(a.id).toBe(itemId('c1', 't', R));
    expect(a.id).toMatch(/^p[0-9a-f]{9}$/);
  });
});

describe('hunksFor', () => {
  const diff = '@@ -1,3 +1,4 @@\n a\n+b\n c\n@@ -40,2 +41,2 @@\n x\n-y\n+z';
  it('keeps the hunks that overlap the test on the right side', () => {
    expect(hunksFor(diff, { line: 2, endLine: 3 }, false)).toContain('+b');
    expect(hunksFor(diff, { line: 2, endLine: 3 }, false)).not.toContain('-y');
    expect(hunksFor(diff, { line: 41, endLine: 42 }, false)).toContain('-y');
    expect(hunksFor(diff, { line: 40, endLine: 40 }, true)).toContain('-y');
    expect(hunksFor(diff, { line: 100, endLine: 101 }, false)).toBe('');
    expect(hunksFor(undefined, { line: 1, endLine: 1 }, false)).toBe('');
  });
});

describe('gather', () => {
  let dir;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'pool-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const write = (id, after, extra = {}) => {
    mkdirSync(join(dir, 'files', id), { recursive: true });
    writeFileSync(join(dir, 'files', id, 'after.txt'), after);
    return { id, repo: `o/${id}`, path: `${id}.test.ts`, sha: 's', hasBefore: false, ...extra };
  };

  it('finds findings per test and offers unflagged tests as decoys for the same rule', () => {
    const a = write(
      'aaa',
      `import { test, expect } from 'vitest';\ntest('flagged', () => { f(); });\ntest('fine', () => { expect(f()).toBe(1); });\n`,
    );
    const b = write(
      'bbb',
      `import { test, expect } from 'vitest';\ntest('x', () => { expect(f()).toBe(2); });\n`,
    );
    writeFileSync(join(dir, 'candidates.jsonl'), [a, b].map((c) => JSON.stringify(c)).join('\n'));
    const { findings, decoys } = gather({ core, poolDir: dir });
    expect(findings.map((f) => [f.cand.id, f.rule, f.testId])).toContainEqual([
      'aaa',
      'oracle/no-assertion',
      'flagged',
    ]);
    const noAssertionDecoys = decoys.filter((d) => d.rule === 'oracle/no-assertion');
    expect(noAssertionDecoys.map((d) => d.testId)).not.toContain('flagged');
    expect(noAssertionDecoys.map((d) => d.testId)).toEqual(expect.arrayContaining(['fine', 'x']));
  });

  it('leaves out excluded candidates, files that do not parse and missing files', () => {
    const a = write('aaa', `import { test } from 'vitest';\ntest('x', () => { f(); });\n`);
    const bad = write('bad', `test('x', () => {`);
    const gone = { id: 'gone', repo: 'o/gone', path: 'gone.test.ts', sha: 's', hasBefore: false };
    writeFileSync(
      join(dir, 'candidates.jsonl'),
      [a, bad, gone].map((c) => JSON.stringify(c)).join('\n'),
    );
    expect(gather({ core, poolDir: dir, exclude: new Set(['aaa']) }).findings).toEqual([]);
    const all = gather({ core, poolDir: dir });
    expect(new Set(all.findings.map((f) => f.cand.id))).toEqual(new Set(['aaa']));
  });
});

describe('refreshFired', () => {
  it('recomputes whether each item fires with the current engine', async () => {
    const { refreshFired } = await import('./pool-items.mjs');
    const dir = mkdtempSync(join(tmpdir(), 'pool-'));
    try {
      mkdirSync(join(dir, 'files', 'aaa'), { recursive: true });
      writeFileSync(
        join(dir, 'files', 'aaa', 'after.txt'),
        `import { test, expect } from 'vitest';\ntest('flagged', () => { f(); });\ntest('fine', () => { expect(f()).toBe(1); });\n`,
      );
      const base = { poolId: 'aaa', path: 'aaa.test.ts', rule: 'oracle/no-assertion' };
      const out = refreshFired(core, dir, [
        { ...base, id: 'p1', testId: 'flagged', fired: false },
        { ...base, id: 'p2', testId: 'fine', fired: true },
      ]);
      expect(out.map((i) => [i.id, i.fired])).toEqual([
        ['p1', true],
        ['p2', false],
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('refreshFired with a pool file missing', () => {
  it('keeps the fired flag of items whose file is not on disk, and counts them', async () => {
    const { refreshFired } = await import('./pool-items.mjs');
    const dir = mkdtempSync(join(tmpdir(), 'pool-'));
    try {
      mkdirSync(join(dir, 'files', 'aaa'), { recursive: true });
      writeFileSync(
        join(dir, 'files', 'aaa', 'after.txt'),
        `import { test, expect } from 'vitest';\ntest('flagged', () => { f(); });\n`,
      );
      const base = { path: 'x.test.ts', rule: 'oracle/no-assertion' };
      const stats = {};
      const out = refreshFired(
        core,
        dir,
        [
          { ...base, id: 'p1', poolId: 'aaa', testId: 'flagged', fired: false },
          { ...base, id: 'p2', poolId: 'gone', testId: 'x', fired: true },
          { ...base, id: 'p3', poolId: 'gone', testId: 'y', fired: false },
        ],
        stats,
      );
      expect(out.map((i) => [i.id, i.fired])).toEqual([
        ['p1', true],
        ['p2', true],
        ['p3', false],
      ]);
      expect(stats.kept).toBe(2);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('usedBatches', () => {
  it('an item without a batch is from the first, so the next free batch is clear', () => {
    expect([...usedBatches([{ id: 'a' }, { id: 'b', batch: 2 }, { id: 'c', batch: 2 }])]).toEqual([
      1, 2,
    ]);
  });

  it('drawing a batch that already exists is refused before anything is drawn', () => {
    const run = spawnSync(
      process.execPath,
      [
        fileURLToPath(new URL('./pool-items.mjs', import.meta.url)),
        '--add',
        '2',
        '--out',
        'unused',
      ],
      { encoding: 'utf8' },
    );
    expect(run.status).toBe(2);
    expect(run.stderr).toMatch(
      /batch 2 is already drawn and labelled; draw a new one with --add 3/,
    );
  });
});
