// Discovery reads only files it claims: a file it does not report is never read, so an
// unreadable non-agent file cannot stop the run (spec §1, exit codes).
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, expect, test, vi } from 'vitest';

const read = vi.hoisted(() => ({ paths: [] as string[] }));
vi.mock('node:fs', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs')>();
  const readFileSync = ((path: string, ...rest: unknown[]) => {
    read.paths.push(String(path));
    if (String(path).endsWith('unreadable.md')) {
      throw Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' });
    }
    return (fs.readFileSync as (...a: unknown[]) => unknown)(path, ...rest);
  }) as typeof fs.readFileSync;
  return { ...fs, default: { ...fs, readFileSync }, readFileSync };
});

const { discover } = await import('../src/discover.js');

const made: string[] = [];
afterAll(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

test('files in a skills folder without SKILL.md are never read', () => {
  const dir = mkdtempSync(join(tmpdir(), 'crashdummy-docs-reads-'));
  made.push(dir);
  const files = {
    'AGENTS.md': '# a',
    '.claude/skills/notes/unreadable.md': '# secret',
    '.claude/skills/notes/big.md': 'x'.repeat(1000),
  };
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
  read.paths = [];
  const found = discover(dir, { git: () => null });
  expect(found.map((f) => f.path)).toEqual(['AGENTS.md']);
  expect(read.paths.filter((p) => p.includes('.claude/skills'))).toEqual([]);
});
