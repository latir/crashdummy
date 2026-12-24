import { existsSync, lstatSync, readFileSync, readdirSync, readlinkSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import { describe, expect, test } from 'vitest';
import { run } from '../src/main.js';
import type { DocsReport } from '../src/report.js';
import {
  FIXTURE_LOADS,
  FIXTURES,
  SUFFIX,
  fixtureNames,
  listFiles,
  materialize,
  readExpected,
} from './helpers/fixtures.js';

const NAMES = [
  'agent-definitions',
  'clean',
  'cursor-mdc',
  'duplicated',
  'duplicated-same-tool',
  'empty',
  'mirrored-skills',
  'mixed-harness',
  'stale',
  'symlinked-skills',
];

// File names an agent tool would load. Used to check the expected lists are complete.
const AGENT_FILE =
  /(^|\/)(AGENTS\.md|CLAUDE\.md|GEMINI\.md|\.cursorrules|\.windsurfrules)$|(^|\/)\.claude\/skills\/[^/]+\/SKILL\.md$|^\.cursor\/rules\/.+\.mdc$|(^|\/)\.github\/copilot-instructions\.md$|^\.claude\/rules\/.+\.md$|^\.github\/instructions\/.+\.instructions\.md$|^\.windsurf\/rules\/[^/]+\.md$|(^|\/)\.claude\/agents\/(?:.+\/)?(?!README\.md$)[^/]+\.md$|^\.cursor\/agents\/[^/]+\.md$|^\.github\/skills\/[^/]+\/SKILL\.md$|(^|\/)\.opencode\/skills\/[^/]+\/SKILL\.md$/;

// Relative markdown links to .md files, resolved from the linking file (spec §3: one level,
// on-demand), and a Cursor rule's `mdc:` links, resolved from the root. Their targets are agent
// files too, so the completeness check must see them.
function linkedMarkdown(dir: string, file: string): string[] {
  const text = readFileSync(join(dir, file), 'utf8');
  const cursorRule = /(^|\/)\.cursor\/rules\/.+\.mdc$|(^|\/)\.cursorrules$/.test(file);
  const out: string[] = [];
  for (const m of text.matchAll(/\]\(([^)#\s]+\.md)(?:#[^)]*)?\)/g)) {
    let target = m[1]!;
    let from = file;
    if (cursorRule && target.startsWith('mdc:')) [target, from] = [target.slice(4), 'x'];
    if (/^[a-z]+:/i.test(target) || target.startsWith('/')) continue;
    const rel = normalize(join(dirname(from), target))
      .split('\\')
      .join('/');
    if (!rel.startsWith('..') && existsSync(join(dir, rel))) out.push(rel);
  }
  return out;
}

test('the fixtures from CD-27, plus duplicated-same-tool (CD-32), symlinked-skills (CD-36), cursor-mdc (CD-37), mirrored-skills (CD-42) and agent-definitions (CD-53), exist', () => {
  expect(fixtureNames()).toEqual(NAMES);
});

test('committed fixture files are inert: everything but a README carries the suffix', () => {
  for (const name of NAMES) {
    for (const file of listFiles(join(FIXTURES, name))) {
      if (file === 'README.md') continue;
      expect(file.endsWith(SUFFIX), `${name}/${file}`).toBe(true);
    }
  }
});

describe.each(NAMES)('fixture %s', (name) => {
  const expected = readExpected(name);
  const dir = materialize(name);

  test('materializes with real filenames and no README', () => {
    const files = listFiles(dir);
    expect(files).not.toContain('README.md');
    expect(files.some((f) => f.endsWith(SUFFIX))).toBe(false);
  });

  test('expected files exist, are sorted and use a known load type', () => {
    const paths = expected.files.map((f) => f.path);
    expect(paths).toEqual([...paths].sort());
    for (const p of paths) expect(existsSync(join(dir, p)), p).toBe(true);
    for (const f of expected.files) expect(FIXTURE_LOADS, f.path).toContain(f.load);
  });

  test('every agent-facing file in the fixture, including linked markdown, is listed as expected', () => {
    const direct = listFiles(dir).filter((f) => AGENT_FILE.test(f));
    const found = new Set([...direct, ...direct.flatMap((f) => linkedMarkdown(dir, f))]);
    const listed = new Set(expected.files.map((f) => f.path));
    for (const f of found) expect(listed.has(f), f).toBe(true);
  });

  test('expected findings point at a real line containing their text', () => {
    for (const f of expected.findings) {
      const lines = readFileSync(join(dir, f.file), 'utf8').split('\n');
      expect(lines[f.line - 1], `${f.file}:${f.line}`).toContain(f.text);
    }
  });

  test('the json report lists exactly the expected files and load types', async () => {
    let out = '';
    const code = await run(['--format', 'json'], {
      cwd: dir,
      stdout: (t) => (out += t),
      stderr: () => {},
    });
    expect(code).toBe(0);
    const report = JSON.parse(out) as DocsReport;
    expect(report.version).toBe(1);
    // Paths and load types always; sizes and skill description fields when the block gives them.
    expect(
      report.files.map((f, i) => {
        const want = expected.files[i] ?? { path: '', load: 'always' };
        const keys = Object.keys(want) as (keyof typeof want)[];
        return Object.fromEntries(keys.map((k) => [k, f[k]]));
      }),
    ).toEqual(expected.files);
    if (expected.totals) {
      const { alwaysLoadedTokens, conditionalTokens, onDemandTokens } = report.totals;
      expect({ alwaysLoadedTokens, conditionalTokens, onDemandTokens }).toEqual(expected.totals);
    }
    // Every finding of every rule, and nothing else (spec §11 row 1). `text` is a substring of
    // the finding's line, checked above against the fixture.
    expect(report.findings.map((f) => ({ rule: f.rule, file: f.file, line: f.line }))).toEqual(
      expected.findings.map((f) => ({ rule: f.rule, file: f.file, line: f.line })),
    );
    // The exact score (spec §8): every block gives a number or null.
    expect(report.score).toBe(expected.score);
  });
});

test('expected blocks agree with the fixtures they describe', () => {
  expect(readExpected('empty')).toEqual({ files: [], findings: [], score: null });
  expect(readExpected('clean').findings).toEqual([]);
  expect(readExpected('mixed-harness').findings).toEqual([]);
  // The inventory fixture (CD-29): every file has a size, and the totals are given.
  const mixed = readExpected('mixed-harness');
  expect(mixed.files.every((f) => f.bytes !== undefined && f.tokens !== undefined)).toBe(true);
  expect(mixed.totals).toEqual({
    alwaysLoadedTokens: 114,
    conditionalTokens: 54,
    onDemandTokens: 47,
  });
  expect(
    readExpected('mixed-harness')
      .files.filter((f) => f.load === 'conditional')
      .map((f) => f.path),
  ).toEqual(['.cursor/rules/ts-files.mdc', 'packages/api/AGENTS.md']);
  expect(
    readExpected('stale')
      .findings.map((f) => f.rule)
      .sort(),
  ).toEqual(['stale/missing-path', 'stale/missing-script', 'stale/missing-symbol']);
  expect(readExpected('duplicated').findings).toHaveLength(2);
  expect(readExpected('duplicated').score).toBe(100);
  const sameTool = readExpected('duplicated-same-tool');
  expect(sameTool.files.every((f) => f.load === 'always')).toBe(true);
  expect(sameTool.findings.map((f) => [f.rule, f.file])).toEqual([
    ['duplicate/section', 'CLAUDE.md'],
    ['duplicate/section', 'docs/agent-rules.md'],
  ]);
  expect(sameTool.score).toBe(64);
  // No provisional scores are left: every block gives the exact number (CD-33).
  for (const name of NAMES) {
    const score = readExpected(name).score;
    expect(score === null || Number.isInteger(score), name).toBe(true);
  }
  expect(readExpected('stale').score).toBe(64);
});

test('linked markdown targets are found, so dropping one from a README fails', () => {
  const skill = materialize('mixed-harness');
  expect(linkedMarkdown(skill, '.claude/skills/release/SKILL.md')).toEqual([
    '.claude/skills/release/reference/checklist.md',
  ]);
  expect(linkedMarkdown(materialize('stale'), 'AGENTS.md')).toEqual(['docs/architecture.md']);
  const mdc = materialize('cursor-mdc');
  expect(linkedMarkdown(mdc, '.cursor/rules/repo.mdc')).toEqual(['docs/repo.md']);
  expect(linkedMarkdown(mdc, 'AGENTS.md')).toEqual([]);
});

test('cursor-mdc: an mdc: target counts on demand and a missing one is one stale path', () => {
  const mdc = readExpected('cursor-mdc');
  expect(mdc.files.find((f) => f.path === 'docs/repo.md')?.load).toBe('on-demand');
  expect(mdc.findings.map((f) => [f.rule, f.file, f.line])).toEqual([
    ['stale/missing-path', '.cursor/rules/repo.mdc', 8],
  ]);
});

test('symlinked-skills commits no symlink: materialize makes .claude/skills a link to skills/', () => {
  expect(readdirSync(join(FIXTURES, 'symlinked-skills', '.claude'))).toEqual([
    'skills.symlink.fixture',
  ]);
  const dir = materialize('symlinked-skills');
  expect(lstatSync(join(dir, '.claude/skills')).isSymbolicLink()).toBe(true);
  expect(readlinkSync(join(dir, '.claude/skills'))).toBe('../skills');
  expect(readExpected('symlinked-skills').files[0]).toMatchObject({
    path: '.claude/skills/lint/SKILL.md',
    descriptionLoad: 'always',
  });
});
