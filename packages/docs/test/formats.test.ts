// Output formats (CD-33, spec §9): pretty, agent and json, snapshotted for every fixture.
import { readFileSync } from 'node:fs';
import { stableJson } from '@crashdummy/shared';
import { describe, expect, test } from 'vitest';
import { formatReport, REPORT_FORMATS, sharedCounts, type Work } from '../src/format.js';
import { run } from '../src/main.js';
import { buildReport, type AgentFile, type DocsReport, type Finding } from '../src/report.js';
import { fixtureNames, materialize } from './helpers/fixtures.js';

async function exec(argv: string[], cwd: string, color?: boolean) {
  let out = '';
  const code = await run(argv, {
    cwd,
    stdout: (t) => (out += t),
    stderr: () => {},
    ...(color === undefined ? {} : { color }),
  });
  return { code, out };
}

const ESC = '\u001b';

describe.each(fixtureNames())('fixture %s', (name) => {
  const dir = materialize(name);

  test.each(REPORT_FORMATS)('%s output matches its snapshot', async (format) => {
    const { code, out } = await exec(['--format', format], dir);
    // A report prints, so the exit code is 0 whatever it found (ADR 0001).
    expect(code).toBe(0);
    expect(out.includes(ESC)).toBe(false);
    await expect(out).toMatchFileSnapshot(`__snapshots__/formats/${name}.${format}.txt`);
  });

  test('pretty --verbose output matches its snapshot', async () => {
    const { code, out } = await exec(['--verbose'], dir);
    expect(code).toBe(0);
    await expect(out).toMatchFileSnapshot(`__snapshots__/formats/${name}.verbose.txt`);
  });

  test('--verbose changes only pretty', async () => {
    for (const format of ['agent', 'json']) {
      const plain = await exec(['--format', format], dir);
      expect(await exec(['--format', format, '--verbose'], dir)).toEqual(plain);
    }
  });

  test('json is the shared stable serialization of the report', async () => {
    const { out } = await exec(['--format', 'json'], dir);
    expect(out).toBe(`${stableJson(JSON.parse(out))}\n`);
  });
});

const file = (over: Partial<AgentFile> & { path: string }): AgentFile => ({
  harnesses: ['agents-md'],
  load: 'always',
  bytes: 400,
  tokens: 100,
  ...over,
});

const finding = (over: Partial<Finding> & { file: string; line: number }): Finding => ({
  rule: 'stale/missing-path',
  severity: 'warn',
  message: 'm.',
  deadTokens: 0,
  ...over,
});

function report(findings: Finding[], files = [file({ path: 'AGENTS.md' })]): DocsReport {
  return { ...buildReport('.', files), findings, score: 90 };
}

describe('pretty', () => {
  test('leads with the always-loaded total and the score', async () => {
    const { out } = await exec([], materialize('duplicated-same-tool'));
    expect(out.split('\n')[0]).toBe(
      'crashdummy-docs: ~140-189 always-loaded tokens, score 66/100 (2 agent-facing files in .)',
    );
  });

  test('no file list by default, but a hint and every finding', async () => {
    const { out } = await exec([], materialize('stale'));
    expect(out).not.toContain('\nAlways loaded\n');
    expect(out).toContain('Run with --verbose for tokens per file.');
    expect(out.match(/dead tokens$/gm)).toHaveLength(3);
  });

  test('--verbose: then files by load type, then findings grouped by file', async () => {
    const { out } = await exec(['--verbose'], materialize('stale'));
    const always = out.indexOf('\nAlways loaded\n');
    const onDemand = out.indexOf('\nOn demand\n');
    const findings = out.indexOf('\nFindings\n');
    expect(always).toBeGreaterThan(0);
    expect(onDemand).toBeGreaterThan(always);
    expect(findings).toBeGreaterThan(onDemand);
    const block = out.slice(findings);
    // One heading per file, its findings below it in line order.
    expect(block.match(/^AGENTS\.md$/m)).toHaveLength(1);
    const lines = block.split('\n').filter((l) => /^ {2}\d/.test(l));
    expect(lines.map((l) => l.trim().split(/\s+/)[0])).toEqual(['4', '6', '8']);
    expect(lines[0]).toContain('stale/missing-script');
    expect(lines[1]).toMatch(/~10-14 dead tokens$/);
  });

  // Copilot round 2 on PR #52: a whole copied file's span holds live sections and gaps; only its
  // dead ranges can share dead lines with another finding.
  test('a whole copied file shares dead lines only through its dead ranges, not its span', () => {
    const whole = finding({
      rule: 'duplicate/section',
      file: 'CLAUDE.md',
      line: 1,
      endLine: 20,
      message: 'This file repeats AGENTS.md, section for section (2 sections).',
      related: { file: 'AGENTS.md', line: 1 },
      deadTokens: 40,
      deadLines: [[1, 5]],
    });
    const live = finding({ file: 'CLAUDE.md', line: 12, ref: 'a', deadTokens: 5 });
    const inside = finding({ file: 'CLAUDE.md', line: 3, ref: 'b', deadTokens: 5 });
    const shared = sharedCounts([whole, live, inside]);
    expect(shared.get(live)).toBeUndefined();
    expect(shared.get(whole)).toBe(1);
    expect(shared.get(inside)).toBe(1);
    const out = formatReport(report([whole, live], [file({ path: 'CLAUDE.md' })]), 'pretty');
    expect(out).not.toContain('shared with');
  });

  test('a skill shows its file bytes once, on its own row, never as a part size', async () => {
    const { out } = await exec(['--verbose'], materialize('mixed-harness'));
    expect(out).toMatch(/~13-18 tokens\s+\.claude\/skills\/release\/SKILL\.md \(description\)\n/);
    expect(out).toMatch(
      /~31-42 tokens\s+\.claude\/skills\/release\/SKILL\.md \(body; file 164 B\)\n/,
    );
    expect(out).not.toMatch(/164 B\s+\.claude\/skills\/release\/SKILL\.md \(body/);
  });

  // Verifier on PR #35: per-finding dead tokens on a shared line must not read as additive.
  test('findings that share dead lines are labelled, with a note that the total counts once', () => {
    const out = formatReport(
      report([
        finding({ file: 'AGENTS.md', line: 3, ref: 'a', deadTokens: 19 }),
        finding({ file: 'AGENTS.md', line: 3, ref: 'b', deadTokens: 19 }),
        finding({ file: 'AGENTS.md', line: 3, ref: 'c', deadTokens: 19 }),
        finding({ file: 'AGENTS.md', line: 5, ref: 'd', deadTokens: 7 }),
      ]),
      'pretty',
    );
    const rows = out.split('\n').filter((l) => /^ {2}\d/.test(l));
    expect(
      rows.filter((r) => r.endsWith('~19-26 dead tokens (shared with 2 other findings)')),
    ).toHaveLength(3);
    expect(rows.at(-1)).toMatch(/m\. {2}~7-9 dead tokens$/);
    expect(out).toContain(
      'Findings that share lines show the same dead tokens; the dead total counts them once.',
    );
  });

  test('no shared lines: no note', async () => {
    const { out } = await exec([], materialize('stale'));
    expect(out).not.toContain('share lines');
  });

  test('no findings: says so', async () => {
    const { out } = await exec([], materialize('clean'));
    expect(out).toContain('No findings.');
  });

  test('colour only when asked (a TTY without NO_COLOR), never otherwise', async () => {
    const dir = materialize('stale');
    expect((await exec([], dir)).out.includes(ESC)).toBe(false);
    expect((await exec([], dir, false)).out.includes(ESC)).toBe(false);
    const coloured = (await exec([], dir, true)).out;
    expect(coloured.includes(ESC)).toBe(true);
    // Colour changes styling only, never the text.
    // oxlint-disable-next-line no-control-regex
    expect(coloured.replace(/\u001b\[\d+m/g, '')).toBe((await exec([], dir)).out);
    // agent and json never carry colour.
    for (const format of ['agent', 'json']) {
      expect((await exec(['--format', format], dir, true)).out.includes(ESC)).toBe(false);
    }
  });
});

describe('agent', () => {
  test('first line: the estimate label, always-loaded total and score', async () => {
    const { out } = await exec(['--format', 'agent'], materialize('stale'));
    expect(out.split('\n')[0]).toBe(
      'crashdummy-docs (token counts are estimates): ~79-107 always-loaded tokens, score 63/100; ~0 conditional, ~13-18 on demand, ~29-39 dead; 2 files, 3 findings.',
    );
  });

  test('one line per finding, ordered by dead tokens, phrased as a fix', async () => {
    const { out } = await exec(['--format', 'agent'], materialize('stale'));
    expect(out.trimEnd().split('\n').slice(1)).toEqual([
      'Fix or remove `src/loader.ts` at AGENTS.md:6 (~10-14 dead tokens): src/loader.ts does not exist relative to AGENTS.md or to the report root.',
      'Fix or remove `loadConfig` at AGENTS.md:8 (~10-14 dead tokens): `loadConfig` is not in the JS/TS code; did you mean `parseConfig` (exported by `src/index.ts`)?',
      'Fix or remove `pnpm lint` at AGENTS.md:4 (~9-12 dead tokens): pnpm lint: "lint" is not a script in package.json.',
    ]);
  });

  test('a dead duplicate: remove the later copy; its pair is one line', async () => {
    const { out } = await exec(['--format', 'agent'], materialize('duplicated-same-tool'));
    expect(out.trimEnd().split('\n').slice(1)).toEqual([
      'Remove the duplicate "Testing" section from docs/agent-rules.md:7-11 (~48-65 dead tokens); it repeats CLAUDE.md:5.',
    ]);
  });

  test('copies read by different tools: keep one copy, one line for the pair', async () => {
    const { out } = await exec(['--format', 'agent'], materialize('duplicated'));
    expect(out.trimEnd().split('\n').slice(1)).toEqual([
      'The "Testing" section in .cursor/rules/testing.mdc:6 repeats CLAUDE.md:3; keep one copy and reference it from the other file.',
    ]);
  });

  test('whole copied files: one line per pair, about the file; partial copies stay per section', async () => {
    const { out } = await exec(['--format', 'agent'], materialize('mirrored-skills'));
    expect(out.trimEnd().split('\n').slice(1)).toEqual([
      '.agents/skills/release/SKILL.md repeats .claude/skills/release/SKILL.md section for section; keep one copy and symlink or reference it from the other path.',
      'The "Commits" section in .claude/skills/commits/SKILL.md:6 repeats .cursor/skills/commits/SKILL.md:6; keep one copy and reference it from the other file.',
      'The "Fixtures" section in .claude/skills/review/SKILL.md:8 repeats .claude/skills/testing/SKILL.md:8; keep one copy and reference it from the other file.',
      'The "Running" section in .claude/skills/review/SKILL.md:13 repeats .claude/skills/testing/SKILL.md:13; keep one copy and reference it from the other file.',
      '.cursor/skills/release/SKILL.md repeats .agents/skills/release/SKILL.md section for section; keep one copy and symlink or reference it from the other path.',
    ]);
  });

  test('a dead whole copied file: remove the file; findings inside it are folded in', () => {
    const out = formatReport(
      report([
        finding({
          rule: 'duplicate/section',
          file: '.claude/CLAUDE.md',
          line: 3,
          endLine: 20,
          message: 'This file repeats CLAUDE.md, section for section (3 sections).',
          related: { file: 'CLAUDE.md', line: 3 },
          deadTokens: 90,
          deadLines: [
            [3, 8],
            [10, 14],
            [16, 20],
          ],
          removable: true,
        }),
        finding({ file: '.claude/CLAUDE.md', line: 12, ref: 'a/b', deadTokens: 5 }),
        finding({
          rule: 'duplicate/section',
          file: 'CLAUDE.md',
          line: 3,
          endLine: 20,
          message: 'This file repeats .claude/CLAUDE.md, section for section (3 sections).',
          related: { file: '.claude/CLAUDE.md', line: 3 },
          deadTokens: 0,
        }),
      ]),
      'agent',
    );
    expect(out.split('\n').slice(1)).toEqual([
      'Remove the duplicate file .claude/CLAUDE.md (~90-122 dead tokens); it repeats CLAUDE.md section for section. That also fixes 1 finding inside it.',
    ]);
  });

  // Copilot round 2 on PR #52: a whole copy with a live section is not deleted, and findings in
  // its live sections are not folded into a removal.
  test('a whole copied file with live sections: keep one copy; nothing inside it is folded in', () => {
    const out = formatReport(
      report([
        finding({
          rule: 'duplicate/section',
          file: 'CLAUDE.md',
          line: 1,
          endLine: 10,
          message: 'This file repeats AGENTS.md, section for section (2 sections).',
          related: { file: 'AGENTS.md', line: 1 },
          deadTokens: 40,
          deadLines: [[1, 5]],
        }),
        finding({ file: 'CLAUDE.md', line: 8, ref: 'a/b', deadTokens: 5 }),
      ]),
      'agent',
    );
    expect(out.split('\n').slice(1)).toEqual([
      'CLAUDE.md repeats AGENTS.md section for section (~40-54 dead tokens in 1 of 2 sections); keep one copy and symlink or reference it from the other path.',
      'Fix or remove `a/b` at CLAUDE.md:8 (~5-7 dead tokens): m.',
    ]);
  });

  // Copilot on PR #35: no dead tokens does not mean different tools. A root CLAUDE.md and a
  // nested, conditional packages/api/CLAUDE.md are both read by Claude Code.
  test('copies one tool reads, one conditional: no claim about different tools', () => {
    const files = [
      file({ path: 'CLAUDE.md', harnesses: ['claude-md'] }),
      file({ path: 'packages/api/CLAUDE.md', harnesses: ['claude-md'], load: 'conditional' }),
    ];
    const dup = (at: string, other: string): Finding =>
      finding({
        rule: 'duplicate/section',
        file: at,
        line: 1,
        message: `The "Testing" section repeats ${other}:1.`,
        related: { file: other, line: 1 },
      });
    const out = formatReport(
      report(
        [dup('CLAUDE.md', 'packages/api/CLAUDE.md'), dup('packages/api/CLAUDE.md', 'CLAUDE.md')],
        files,
      ),
      'agent',
    );
    expect(out.split('\n').slice(1)).toEqual([
      'The "Testing" section in CLAUDE.md:1 repeats packages/api/CLAUDE.md:1; keep one copy and reference it from the other file.',
    ]);
    expect(out).not.toMatch(/different agent tools|other tool/);
  });

  // Verifier on PR #35: a finding inside a section the agent is told to remove is fixed by that
  // removal, so it is left out and counted on the removal line instead.
  test('findings inside a removed duplicate section are folded into the removal line', () => {
    const out = formatReport(
      report([
        finding({
          rule: 'duplicate/section',
          file: 'AGENTS.md',
          line: 5,
          endLine: 9,
          message: 'The "Testing" section repeats CLAUDE.md:1.',
          related: { file: 'CLAUDE.md', line: 1 },
          deadTokens: 30,
        }),
        finding({ file: 'AGENTS.md', line: 7, ref: 'a/b', deadTokens: 5 }),
        finding({ file: 'AGENTS.md', line: 9, ref: 'c/d', deadTokens: 5 }),
        finding({ file: 'AGENTS.md', line: 12, ref: 'e/f', deadTokens: 4 }),
      ]),
      'agent',
    );
    expect(out.split('\n').slice(1)).toEqual([
      'Remove the duplicate "Testing" section from AGENTS.md:5-9 (~30-41 dead tokens); it repeats CLAUDE.md:1. That also fixes 2 findings inside it.',
      'Fix or remove `e/f` at AGENTS.md:12 (~4-5 dead tokens): m.',
    ]);
  });

  // Verifier on PR #35: three findings on one line each show that line's dead tokens, which
  // read as additive; the total counts them once.
  test('findings that share dead lines say so', () => {
    const out = formatReport(
      report([
        finding({ file: 'AGENTS.md', line: 3, ref: 'a', deadTokens: 19 }),
        finding({ file: 'AGENTS.md', line: 3, ref: 'b', deadTokens: 19 }),
        finding({ file: 'AGENTS.md', line: 5, ref: 'c', deadTokens: 7 }),
      ]),
      'agent',
    );
    expect(out.split('\n').slice(1)).toEqual([
      'Fix or remove `a` at AGENTS.md:3 (~19-26 dead tokens, shared with 1 other finding): m.',
      'Fix or remove `b` at AGENTS.md:3 (~19-26 dead tokens, shared with 1 other finding): m.',
      'Fix or remove `c` at AGENTS.md:5 (~7-9 dead tokens): m.',
    ]);
  });

  test('at most 25 lines; the last says how many were cut', () => {
    const many = Array.from({ length: 40 }, (_, i) =>
      finding({ file: 'AGENTS.md', line: i + 1, ref: `x/${i}`, deadTokens: i % 3 }),
    );
    const lines = formatReport(report(many), 'agent').split('\n');
    expect(lines).toHaveLength(25);
    expect(lines[24]).toBe('…and 17 more: run with --format json for every finding.');
    // Most dead tokens first, then report order.
    expect(lines[1]).toContain('AGENTS.md:3 ');
    expect(lines[2]).toContain('AGENTS.md:6 ');
  });

  test('an unknown rule still prints its location and message', () => {
    const out = formatReport(
      report([finding({ rule: 'x/y', file: 'AGENTS.md', line: 2, message: 'Something.' })]),
      'agent',
    );
    expect(out.split('\n')[1]).toBe('AGENTS.md:2: Something.');
  });
});

describe('no score gates (spec §1, ADR 0001)', () => {
  test('--max-tokens and --min-score do not exist', async () => {
    const dir = materialize('clean');
    for (const flag of ['--max-tokens=1', '--min-score=100']) {
      expect((await exec([flag], dir)).code).toBe(3);
    }
  });

  test('findings never change the exit code', async () => {
    for (const format of REPORT_FORMATS) {
      expect((await exec(['--format', format], materialize('stale'))).code).toBe(0);
    }
  });
});

describe('the json schema is documented in the package README', () => {
  test('every key any fixture report prints appears in the README schema block', async () => {
    const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
    const schema = readme.split('## JSON schema')[1]?.match(/```ts\n([\s\S]*?)\n```/)?.[1];
    expect(schema).toBeDefined();
    expect(schema).toContain('version: 1;');
    const keys = new Set<string>();
    const collect = (v: unknown): void => {
      if (Array.isArray(v)) v.forEach(collect);
      else if (v && typeof v === 'object') {
        for (const [k, x] of Object.entries(v)) {
          keys.add(k);
          collect(x);
        }
      }
    };
    for (const name of fixtureNames()) {
      collect(JSON.parse((await exec(['--format', 'json'], materialize(name))).out));
    }
    expect(keys.size).toBeGreaterThan(15);
    for (const key of keys) expect(schema, key).toMatch(new RegExp(`\\b${key}\\??:`));
  });
});

// Copilot round 2 on PR #35: labelling shared dead lines compared every pair of findings in a
// file, and folding findings into a removed section scanned the whole report per section. Both
// were quadratic. Asserted as deterministic work counts at n and 4n, never as time: linear or
// n log n work grows about 4x to 5x; quadratic work grows 16x.
describe('formatting scales with the number of findings', () => {
  /** n findings with dead tokens in one file, overlapping in threes. */
  const oneFile = (n: number) =>
    Array.from({ length: n }, (_, i) =>
      finding({ file: 'AGENTS.md', line: Math.floor(i / 3) + 1, ref: `x/${i}`, deadTokens: 1 }),
    );

  test('shared dead lines are counted without comparing every pair', () => {
    const shared = sharedCounts(oneFile(6));
    expect([...shared.values()]).toEqual([2, 2, 2, 2, 2, 2]);
    const steps = (n: number) => {
      const work: Work = { steps: 0 };
      sharedCounts(oneFile(n), work);
      return work.steps;
    };
    expect(steps(4000) / steps(1000)).toBeLessThan(6);
  });

  /**
   * n dead duplicate sections, one per file, each with a finding inside it, and n other findings
   * elsewhere. `reads` counts reads of the findings' `file`: deterministic work, unlike time.
   */
  function sections(n: number) {
    const counter = { reads: 0 };
    const counted = (f: Finding): Finding => {
      const { file: path, ...rest } = f;
      return Object.defineProperty(rest, 'file', {
        enumerable: true,
        get: () => (counter.reads++, path),
      }) as Finding;
    };
    const out: Finding[] = [];
    for (let i = 0; i < n; i++) {
      const path = `d/${String(i).padStart(6, '0')}.md`;
      out.push(
        finding({
          rule: 'duplicate/section',
          file: path,
          line: 1,
          endLine: 3,
          message: 'The "T" section repeats CLAUDE.md:1.',
          related: { file: 'CLAUDE.md', line: 1 },
          deadTokens: 9,
        }),
        finding({ file: path, line: 2, ref: `x/${i}`, deadTokens: 1 }),
        finding({ file: 'z.md', line: i + 1, ref: `y/${i}` }),
      );
    }
    return { report: report(out.map(counted)), counter };
  }

  test('a removed section visits only the findings inside it', () => {
    const lines = formatReport(sections(3).report, 'agent').split('\n');
    expect(lines[1]).toContain('d/000000.md:1-3');
    expect(lines[1]).toContain('That also fixes 1 finding inside it.');
    expect(lines.some((l) => l.includes('x/0'))).toBe(false);
    expect(lines.some((l) => l.includes('y/0'))).toBe(true);
    const reads = (n: number) => {
      const { report: r, counter } = sections(n);
      formatReport(r, 'agent');
      return counter.reads;
    };
    // Linear work grows 4x at 4n; scanning the report per section grows 16x.
    expect(reads(800) / reads(200)).toBeLessThan(6);
  });
});
