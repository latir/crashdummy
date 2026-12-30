// Inventory (CD-29, spec §2, §4, §5, §11 row 4): sizes, token estimates, load-type totals, the
// estimate label in every format, determinism and the report shape.
import { cpSync, mkdtempSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, expectTypeOf, test } from 'vitest';
import { formatReport } from '../src/format.js';
import { run } from '../src/main.js';
import {
  buildReport,
  tokenParts,
  totalsOf,
  type AgentFile,
  type DocsReport,
  type Finding,
} from '../src/report.js';
import { fixtureNames, materialize } from './helpers/fixtures.js';

async function exec(argv: string[], cwd: string): Promise<string> {
  let out = '';
  const code = await run(argv, { cwd, stdout: (t) => (out += t), stderr: () => {} });
  expect(code).toBe(0);
  return out;
}

const file = (over: Partial<AgentFile> & { path: string }): AgentFile => ({
  harnesses: ['agents-md'],
  load: 'always',
  bytes: 40,
  tokens: 10,
  ...over,
});

describe('tokenParts: what a file counts as (spec §4)', () => {
  test('a plain file is one part, by its load', () => {
    expect(tokenParts(file({ path: 'AGENTS.md' }))).toEqual([
      { part: 'file', load: 'always', tokens: 10 },
    ]);
  });

  test('a root skill counts twice: description always, body on demand', () => {
    const skill = file({
      path: '.claude/skills/a/SKILL.md',
      load: 'on-demand',
      tokens: 41,
      descriptionTokens: 14,
      descriptionLoad: 'always',
    });
    expect(tokenParts(skill)).toEqual([
      { part: 'description', load: 'always', tokens: 14 },
      { part: 'body', load: 'on-demand', tokens: 27 },
    ]);
  });

  test('a nested skill description is conditional', () => {
    const skill = file({
      path: 'p/.claude/skills/a/SKILL.md',
      load: 'on-demand',
      tokens: 20,
      descriptionTokens: 5,
      descriptionLoad: 'conditional',
    });
    expect(tokenParts(skill).map((p) => p.load)).toEqual(['conditional', 'on-demand']);
  });

  test('a description that is never loaded is not counted apart', () => {
    const skill = file({ path: 'S/SKILL.md', load: 'on-demand', tokens: 20, descriptionTokens: 5 });
    expect(tokenParts(skill)).toEqual([{ part: 'file', load: 'on-demand', tokens: 20 }]);
  });

  test('a skill imported as always already holds its description', () => {
    const skill = file({
      path: 'S/SKILL.md',
      tokens: 20,
      descriptionTokens: 5,
      descriptionLoad: 'always',
    });
    expect(tokenParts(skill)).toEqual([{ part: 'file', load: 'always', tokens: 20 }]);
  });

  test('a description larger than the file is clamped; parts always sum to tokens', () => {
    const skill = file({
      path: 'S/SKILL.md',
      load: 'on-demand',
      tokens: 3,
      descriptionTokens: 9,
      descriptionLoad: 'always',
    });
    const parts = tokenParts(skill);
    expect(parts.reduce((n, p) => n + p.tokens, 0)).toBe(3);
    expect(parts.every((p) => p.tokens >= 0)).toBe(true);
  });

  test('totals are the sum of the parts', () => {
    const files = [
      file({ path: 'AGENTS.md', tokens: 7 }),
      file({ path: 'a/AGENTS.md', load: 'conditional', tokens: 5 }),
      file({
        path: '.claude/skills/a/SKILL.md',
        load: 'on-demand',
        tokens: 41,
        descriptionTokens: 14,
        descriptionLoad: 'always',
      }),
    ];
    expect(totalsOf(files)).toEqual({
      alwaysLoadedTokens: 21,
      conditionalTokens: 5,
      onDemandTokens: 27,
      deadTokens: 0,
    });
  });
});

describe('every format labels tokens as an estimate and leads with the always-loaded total', () => {
  const dir = materialize('mixed-harness');

  test('pretty: first line is the always-loaded total, then the inventory by load type', async () => {
    const out = await exec(['--verbose'], dir);
    const lines = out.trimEnd().split('\n');
    expect(lines[0]).toContain('~107-144 always-loaded tokens');
    expect(lines[0]).toContain('8 agent-facing files');
    // Every token number carries `~`; the only bare numbers are bytes, counts and the score.
    for (const m of out.matchAll(/(\S*)\s*tokens?\b/g)) {
      if (/\d/.test(m[1]!)) expect(m[1], m[0]).toMatch(/^~\d+(-\d+)?$/);
    }
    expect(out).toContain('estimate');
    const always = out.indexOf('Always loaded');
    const conditional = out.indexOf('Conditional');
    const onDemand = out.indexOf('On demand');
    expect(always).toBeGreaterThan(0);
    expect(conditional).toBeGreaterThan(always);
    expect(onDemand).toBeGreaterThan(conditional);
    const section = (from: number, to: number) => out.slice(from, to);
    // A file row: tokens, bytes, path.
    expect(section(always, conditional)).toMatch(/~39-53 tokens\s+145 B\s+AGENTS\.md/);
    expect(section(conditional, onDemand)).toMatch(
      /~23-31 tokens\s+107 B\s+packages\/api\/AGENTS\.md/,
    );
    // The skill appears twice: its description where it loads, its body on demand.
    expect(section(always, conditional)).toMatch(
      /~13-18 tokens\s+\.claude\/skills\/release\/SKILL\.md \(description\)/,
    );
    // Its bytes are the file's, labelled so (CD-33: they never read as the body's size).
    expect(section(onDemand, out.length)).toMatch(
      /~31-42 tokens\s+\.claude\/skills\/release\/SKILL\.md \(body; file 164 B\)/,
    );
    // `.cursor/rules` is verified against Cursor's docs (CD-37): no provisional label.
    expect(out).not.toContain('(provisional)');
  });

  test('pretty: a file from a provisional entry is labelled', async () => {
    const legacy = materialize('mixed-harness');
    writeFileSync(join(legacy, '.cursorrules'), 'Use tabs.\n');
    expect(await exec(['--verbose'], legacy)).toContain('.cursorrules (provisional)');
  });

  test('agent: one plain line that leads with the always-loaded total', async () => {
    const out = await exec(['--format', 'agent'], dir);
    expect(out.trim().split('\n')).toHaveLength(1);
    expect(out).toMatch(
      /^crashdummy-docs \(token counts are estimates\): ~107-144 always-loaded tokens, score 100\/100;/,
    );
    expect(out).toContain('~51-69 conditional');
    expect(out).toContain('~55-74 on demand');
    expect(out).toContain('estimate');
    expect(out.includes('\u001b')).toBe(false);
  });

  test('json: the field documents the estimate; values are plain numbers', async () => {
    const report = JSON.parse(await exec(['--format', 'json'], dir)) as DocsReport;
    expect(report.totals.alwaysLoadedTokens).toBe(107);
    expect(typeof report.files[0]!.tokens).toBe('number');
  });

  test('an empty folder still leads with the always-loaded total', async () => {
    const empty = mkdtempSync(join(tmpdir(), 'crashdummy-docs-inv-'));
    try {
      const pretty = await exec([], empty);
      expect(pretty.split('\n')[0]).toContain('~0 always-loaded tokens');
      expect(pretty).toContain('no agent-facing files found');
    } finally {
      rmSync(empty, { recursive: true, force: true });
    }
  });

  test('formatReport is pure: the same report gives the same text', () => {
    const report = buildReport('.', [file({ path: 'AGENTS.md' })]);
    for (const f of ['pretty', 'agent', 'json'] as const) {
      expect(formatReport(report, f)).toBe(formatReport(structuredClone(report), f));
    }
  });
});

describe('deterministic and stable (spec §11 row 4)', () => {
  const made: string[] = [];
  afterAll(() => {
    for (const d of made) rmSync(d, { recursive: true, force: true });
  });

  test.each(fixtureNames())('%s: two runs give byte-identical json', async (name) => {
    const dir = materialize(name);
    const first = await exec(['--format', 'json'], dir);
    expect(await exec(['--format', 'json'], dir)).toBe(first);
  });

  test('file creation order on disk does not change the json', async () => {
    // Copy the fixture's files in reverse order into a fresh tree: directory listing order
    // differs, the report must not.
    const a = materialize('mixed-harness');
    const b = mkdtempSync(join(tmpdir(), 'crashdummy-docs-order-'));
    made.push(b);
    const entries = readdirSync(a, { recursive: true, withFileTypes: true })
      .filter((e) => e.isFile())
      .map((e) => join(e.parentPath, e.name).slice(a.length + 1))
      .reverse();
    for (const rel of entries) cpSync(join(a, rel), join(b, `${rel}.tmp`), { recursive: true });
    for (const rel of entries) renameSync(join(b, `${rel}.tmp`), join(b, rel));
    const strip = (s: string) => s.replace(/"root": ".*"/, '');
    expect(strip(await exec(['--format', 'json', b], tmpdir()))).toBe(
      strip(await exec(['--format', 'json', a], tmpdir())),
    );
  });

  // The shape snapshot: any change to the report type fails here (and in typecheck) until a
  // `version` decision is made (spec §2: `version` stays 1 until the first publish).
  test('report shape snapshot', async () => {
    expectTypeOf<keyof DocsReport>().toEqualTypeOf<
      'version' | 'root' | 'files' | 'findings' | 'score' | 'tokenHighFactor' | 'totals'
    >();
    expectTypeOf<keyof DocsReport['totals']>().toEqualTypeOf<
      'alwaysLoadedTokens' | 'conditionalTokens' | 'onDemandTokens' | 'deadTokens'
    >();
    expectTypeOf<keyof AgentFile>().toEqualTypeOf<
      | 'path'
      | 'harnesses'
      | 'load'
      | 'bytes'
      | 'tokens'
      | 'descriptionTokens'
      | 'descriptionLoad'
      | 'provisional'
    >();
    expectTypeOf<keyof Finding>().toEqualTypeOf<
      | 'rule'
      | 'severity'
      | 'file'
      | 'line'
      | 'endLine'
      | 'message'
      | 'ref'
      | 'related'
      | 'deadTokens'
      | 'deadLines'
      | 'removable'
    >();

    // Runtime key order is part of the byte-stable json.
    const report = JSON.parse(
      await exec(['--format', 'json'], materialize('mixed-harness')),
    ) as DocsReport;
    expect(Object.keys(report)).toEqual([
      'version',
      'root',
      'files',
      'findings',
      'score',
      'tokenHighFactor',
      'totals',
    ]);
    expect(report.version).toBe(1);
    expect(Object.keys(report.totals)).toEqual([
      'alwaysLoadedTokens',
      'conditionalTokens',
      'onDemandTokens',
      'deadTokens',
    ]);
    const skill = report.files.find((f) => f.path.endsWith('SKILL.md'))!;
    expect(Object.keys(skill)).toEqual([
      'path',
      'harnesses',
      'load',
      'bytes',
      'tokens',
      'descriptionTokens',
      'descriptionLoad',
    ]);
    const rule = report.files.find((f) => f.path === '.cursor/rules/always.mdc')!;
    expect(Object.keys(rule)).toEqual(['path', 'harnesses', 'load', 'bytes', 'tokens']);
    // A provisional file (.cursorrules is unverified, CD-37) puts the flag last.
    const withLegacy = materialize('mixed-harness');
    writeFileSync(join(withLegacy, '.cursorrules'), 'Use tabs.\n');
    const legacyReport = JSON.parse(await exec(['--format', 'json'], withLegacy)) as DocsReport;
    const legacy = legacyReport.files.find((f) => f.path === '.cursorrules')!;
    expect(Object.keys(legacy)).toEqual([
      'path',
      'harnesses',
      'load',
      'bytes',
      'tokens',
      'provisional',
    ]);

    const stale = JSON.parse(await exec(['--format', 'json'], materialize('stale'))) as DocsReport;
    const allowed = ['rule', 'severity', 'file', 'line', 'message', 'ref', 'related', 'deadTokens'];
    expect(stale.findings.length).toBeGreaterThan(0);
    for (const f of stale.findings) {
      const keys = Object.keys(f);
      expect(keys.filter((k) => !allowed.includes(k))).toEqual([]);
      // Keys appear in the type's order.
      expect(keys).toEqual(allowed.filter((k) => keys.includes(k)));
    }
  });
});
