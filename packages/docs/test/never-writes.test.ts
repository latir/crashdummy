// Spec §11 row 3: the tool never writes. Fixture trees hash the same before and after a run in
// every format, and the source imports no filesystem write API.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, readlinkSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { run } from '../src/main.js';
import { REPORT_FORMATS } from '../src/format.js';
import { fixtureNames, materialize } from './helpers/fixtures.js';

/** A hash of every directory, file (with content) and link under `dir`. */
function hashTree(dir: string): string {
  const hash = createHash('sha256');
  const visit = (d: string) => {
    const entries = readdirSync(d, { withFileTypes: true });
    entries.sort((a, b) => (a.name < b.name ? -1 : 1));
    for (const entry of entries) {
      const full = join(d, entry.name);
      const rel = relative(dir, full);
      if (entry.isSymbolicLink()) hash.update(`l:${rel}->${readlinkSync(full)}\0`);
      else if (entry.isDirectory()) {
        hash.update(`d:${rel}\0`);
        visit(full);
      } else hash.update(`f:${rel}\0`).update(readFileSync(full)).update('\0');
    }
  };
  visit(dir);
  return hash.digest('hex');
}

describe.each(fixtureNames())('fixture %s is unchanged by a run', (name) => {
  test.each(REPORT_FORMATS)('in %s format', async (format) => {
    const dir = materialize(name);
    const before = hashTree(dir);
    const code = await run(['--format', format], {
      cwd: dir,
      stdout: () => {},
      stderr: () => {},
    });
    expect(code).toBe(0);
    expect(hashTree(dir)).toBe(before);
  });
});

test('the tree hash sees a changed file and an added directory', () => {
  const dir = materialize('clean');
  const before = hashTree(dir);
  writeFileSync(join(dir, 'AGENTS.md'), 'changed');
  const changed = hashTree(dir);
  expect(changed).not.toBe(before);
  mkdirSync(join(dir, 'new'));
  expect(hashTree(dir)).not.toBe(changed);
  rmSync(join(dir, 'new'), { recursive: true });
  expect(hashTree(dir)).toBe(changed);
});

const WRITE_APIS = [
  'writeFile',
  'appendFile',
  'mkdir',
  'mkdtemp',
  'rm',
  'rmdir',
  'rename',
  'unlink',
  'copyFile',
  'cp',
  'createWriteStream',
  'truncate',
  'ftruncate',
  'symlink',
  'link',
  'chmod',
  'chown',
  'utimes',
  'write',
  'writev',
];
const FORBIDDEN = new Set(WRITE_APIS.flatMap((n) => [n, `${n}Sync`]));
const FS_MODULE = /^(node:)?fs(\/promises)?$/;

/** Uses of filesystem write APIs in a TypeScript source text. */
function writeApiUses(source: string): string[] {
  const out: string[] = [];
  for (const m of source.matchAll(/import\s+([\s\S]*?)\s+from\s+['"]([^'"]+)['"]/g)) {
    if (!FS_MODULE.test(m[2]!)) continue;
    const clause = m[1]!;
    const named = /\{([\s\S]*)\}/.exec(clause)?.[1] ?? '';
    for (const spec of named.split(',')) {
      const name = spec
        .trim()
        .replace(/^type\s+/, '')
        .split(/\s+as\s+/)[0]!
        .trim();
      if (FORBIDDEN.has(name)) out.push(`imports ${name} from ${m[2]}`);
      if (name === 'promises') out.push(`imports promises from ${m[2]}`);
    }
    const rest = clause
      .replace(/\{[\s\S]*\}/, '')
      .replace(/,/g, ' ')
      .trim();
    if (rest !== '' && rest !== 'type') out.push(`imports ${rest} from ${m[2]} (whole module)`);
  }
  for (const m of source.matchAll(/\b(?:import|require)\s*\(\s*['"]([^'"]+)['"]\s*\)/g)) {
    if (FS_MODULE.test(m[1]!)) out.push(`loads ${m[1]} dynamically`);
  }
  for (const m of source.matchAll(/\bopen(?:Sync)?\s*\([^)]*?,\s*['"`]([^'"`]*)['"`]/g)) {
    if (/[wa+]/.test(m[1]!)) out.push(`opens with flags ${m[1]}`);
  }
  for (const m of source.matchAll(/\bO_(WRONLY|RDWR|CREAT|APPEND|TRUNC)\b/g)) {
    out.push(`uses O_${m[1]}`);
  }
  return out;
}

const SRC = fileURLToPath(new URL('../src', import.meta.url));

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory()
      ? sourceFiles(join(dir, e.name))
      : e.name.endsWith('.ts')
        ? [join(dir, e.name)]
        : [],
  );
}

// ADR 0007: the usage log is the one thing the tool writes, from one module.
const WRITER = join(SRC, 'usage', 'log.ts');

test('only the usage log module writes', () => {
  expect(writeApiUses(readFileSync(WRITER, 'utf8'))).toEqual([
    'imports appendFileSync from node:fs',
    'imports mkdirSync from node:fs',
  ]);
});

test('the rest of src imports and uses no filesystem write API', () => {
  const files = sourceFiles(SRC).filter((f) => f !== WRITER);
  expect(files.length).toBeGreaterThan(0);
  for (const file of files) {
    expect(writeApiUses(readFileSync(file, 'utf8')), relative(SRC, file)).toEqual([]);
  }
});

test('the source scan catches write APIs', () => {
  expect(writeApiUses(`import { readFileSync, writeFileSync } from 'node:fs';`)).toEqual([
    'imports writeFileSync from node:fs',
  ]);
  expect(writeApiUses(`import {\n  mkdir as md,\n  rm,\n} from 'fs/promises';`)).toEqual([
    'imports mkdir from fs/promises',
    'imports rm from fs/promises',
  ]);
  expect(writeApiUses(`import * as fs from 'node:fs';`)).toEqual([
    'imports * as fs from node:fs (whole module)',
  ]);
  expect(writeApiUses(`import fs, { statSync } from 'fs';`)).toEqual([
    'imports fs from fs (whole module)',
  ]);
  expect(writeApiUses(`import { promises } from 'node:fs';`)).toEqual([
    'imports promises from node:fs',
  ]);
  expect(writeApiUses(`const fs = await import('node:fs');`)).toEqual([
    'loads node:fs dynamically',
  ]);
  expect(writeApiUses(`openSync(p, 'w'); openSync(p, "a+"); openSync(p, 'r');`)).toEqual([
    'opens with flags w',
    'opens with flags a+',
  ]);
  expect(writeApiUses(`openSync(p, constants.O_WRONLY)`)).toEqual(['uses O_WRONLY']);
  expect(writeApiUses(`import { readFileSync, statSync, type Dirent } from 'node:fs';`)).toEqual(
    [],
  );
});
