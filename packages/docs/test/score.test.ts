// Score and dead tokens (CD-33, spec §8, ADR 0003): per-file dead tokens from merged character
// ranges, the score, and how checks' findings feed them.
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { deadTokensOf, measure } from '../src/checks/dead.js';
import { discover } from '../src/discover.js';
import { run } from '../src/main.js';
import { buildReport, type AgentFile, type DocsReport } from '../src/report.js';
import { scoreOf } from '../src/score.js';
import { estimateTokens } from '../src/tokens.js';
import type { CheckFinding } from '../src/checks/context.js';

const agentFile = (path: string, text: string, over: Partial<AgentFile> = {}): AgentFile => ({
  path,
  harnesses: ['agents-md'],
  load: 'always',
  bytes: text.length,
  tokens: estimateTokens(text),
  ...over,
});

const stale = (file: string, line: number): CheckFinding => ({
  rule: 'stale/missing-path',
  severity: 'warn',
  file,
  line,
  message: 'x',
  deadLines: [[line, line]],
});

/** A report built from in-memory texts. */
function reportOf(texts: Record<string, string>, files: AgentFile[], findings: CheckFinding[]) {
  return buildReport('.', files, findings, (p) => texts[p]!);
}

describe('scoreOf (spec §8)', () => {
  test('null when nothing is always loaded, never 0', () => {
    expect(scoreOf(0, 0)).toBeNull();
  });

  test('the live share, rounded', () => {
    expect(scoreOf(100, 0)).toBe(100);
    expect(scoreOf(100, 20)).toBe(80);
    expect(scoreOf(157, 56)).toBe(64);
    expect(scoreOf(3, 1)).toBe(67);
    expect(scoreOf(10, 10)).toBe(0);
  });

  test('clamped to 0..100 even if dead exceeds always (it never should)', () => {
    expect(scoreOf(10, 11)).toBe(0);
  });
});

describe('dead tokens from character ranges', () => {
  // 4 lines of 10 characters each with their line breaks: 40 characters, set to 10 tokens.
  const text = 'aaaaaaaaa\nbbbbbbbbb\nccccccccc\nddddddddd\n';

  test('a line counts with its line break', () => {
    const m = measure(agentFile('AGENTS.md', text, { tokens: 10 }), text);
    expect(deadTokensOf(m, [[2, 2]])).toBe(Math.round((10 * 10) / 40));
  });

  test('overlapping ranges count once', () => {
    const m = measure(agentFile('AGENTS.md', text, { tokens: 10 }), text);
    expect(
      deadTokensOf(m, [
        [1, 3],
        [2, 2],
        [3, 3],
      ]),
    ).toBe(deadTokensOf(m, [[1, 3]]));
    expect(deadTokensOf(m, [[1, 3]])).toBe(Math.round((10 * 30) / 40));
  });

  test('a fully dead file is all its tokens, never more', () => {
    const m = measure(agentFile('AGENTS.md', text, { tokens: 10 }), text);
    expect(
      deadTokensOf(m, [
        [1, 4],
        [1, 9],
      ]),
    ).toBe(10);
  });

  test('a file without a trailing line break: the last line still counts whole', () => {
    const t = 'aaa\nbbb';
    const m = measure(agentFile('AGENTS.md', t, { tokens: 2 }), t);
    expect(deadTokensOf(m, [[2, 2]])).toBe(Math.round((2 * 3) / 7));
    expect(deadTokensOf(m, [[1, 2]])).toBe(2);
  });

  test('conditional and on-demand files have no always-loaded text: 0', () => {
    for (const load of ['conditional', 'on-demand'] as const) {
      const m = measure(agentFile('a/AGENTS.md', text, { load }), text);
      expect(deadTokensOf(m, [[1, 4]])).toBe(0);
    }
  });

  test('an empty always-loaded file is 0, never NaN', () => {
    const m = measure(agentFile('AGENTS.md', ''), '');
    expect(deadTokensOf(m, [[1, 1]])).toBe(0);
  });

  test('a skill with an always-loaded description: only its description lines count', () => {
    const skill =
      '---\nname: rel\ndescription: Releases with\n  `scripts/gone.sh`.\n---\n\nBody `x/y`.\n';
    const file = agentFile('.claude/skills/rel/SKILL.md', skill, {
      harnesses: ['claude-skills'],
      load: 'on-demand',
      descriptionTokens: 8,
      descriptionLoad: 'always',
    });
    const m = measure(file, skill);
    // Lines 3-4 are the description: 27 + 21 characters with their line breaks.
    expect(deadTokensOf(m, [[4, 4]])).toBe(Math.round((8 * 21) / 48));
    expect(deadTokensOf(m, [[3, 4]])).toBe(8);
    expect(deadTokensOf(m, [[7, 7]])).toBe(0);
    expect(deadTokensOf(m, [[1, 7]])).toBe(8);
  });

  // Discovery reads a blank description as missing and loads the first paragraph instead; the
  // dead-token measure must count those same lines, not the blank `description:` key.
  test('a skill with a blank description: its first paragraph is the always-loaded text', () => {
    const skill = '---\nname: rel\ndescription: "   "\n---\n\nRun `scripts/gone.sh`.\n';
    const dir = mkdtempSync(join(tmpdir(), 'crashdummy-docs-blank-description-'));
    try {
      mkdirSync(join(dir, '.claude/skills/rel'), { recursive: true });
      writeFileSync(join(dir, '.claude/skills/rel/SKILL.md'), skill);
      const [file] = discover(dir, { git: () => null });
      expect(file?.descriptionLoad).toBe('always');
      const m = measure(file!, skill);
      expect(deadTokensOf(m, [[6, 6]])).toBe(file!.descriptionTokens);
      expect(deadTokensOf(m, [[3, 3]])).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('a skill imported as always counts its whole file', () => {
    const skill = '---\ndescription: D.\n---\n\nBody.\n';
    const file = agentFile('.claude/skills/x/SKILL.md', skill, {
      load: 'always',
      descriptionTokens: 2,
      descriptionLoad: 'always',
    });
    expect(deadTokensOf(measure(file, skill), [[5, 5]])).toBe(
      Math.round((file.tokens * 6) / [...skill].length),
    );
  });

  test('characters are code points, not UTF-16 units', () => {
    const t = '😀😀😀😀\nabcd\n';
    const m = measure(agentFile('AGENTS.md', t, { tokens: 3 }), t);
    // 10 code points, set to 3 tokens; line 1 is 5 of them.
    expect(deadTokensOf(m, [[1, 1]])).toBe(Math.round((3 * 5) / 10));
  });
});

describe('buildReport fills the score and dead totals', () => {
  test('nothing always loaded: score null, dead 0', () => {
    const text = 'x `a/b`\n';
    const r = reportOf(
      { 'a/AGENTS.md': text },
      [agentFile('a/AGENTS.md', text, { load: 'conditional' })],
      [stale('a/AGENTS.md', 1)],
    );
    expect(r.score).toBeNull();
    expect(r.totals.deadTokens).toBe(0);
  });

  test('no findings: score 100', () => {
    const text = 'Use pnpm.\n';
    const r = reportOf({ 'AGENTS.md': text }, [agentFile('AGENTS.md', text)], []);
    expect(r.score).toBe(100);
    expect(r.totals.deadTokens).toBe(0);
  });

  test('per-file dead tokens merge ranges, so overlapping findings count once', () => {
    const text =
      '## Testing\n\nRun `pnpm gone` first.\nKeep tests small and isolated.\n\n## Other\n\nZ.\n';
    const file = agentFile('CLAUDE.md', text);
    const dup: CheckFinding = {
      rule: 'duplicate/section',
      severity: 'warn',
      file: 'CLAUDE.md',
      line: 1,
      message: 'x',
      deadLines: [[1, 4]],
    };
    const r = reportOf({ 'CLAUDE.md': text }, [file], [dup, stale('CLAUDE.md', 3)]);
    const m = measure(file, text);
    expect(r.totals.deadTokens).toBe(deadTokensOf(m, [[1, 4]]));
    expect(r.score).toBe(scoreOf(file.tokens, deadTokensOf(m, [[1, 4]])));
  });

  test('one finding with several dead ranges counts each once, merged with the others', () => {
    const text = '## A\n\nOne two three.\n\n## B\n\nFour five six.\n\n## C\n\nSeven.\n';
    const file = agentFile('CLAUDE.md', text);
    const whole: CheckFinding = {
      rule: 'duplicate/section',
      severity: 'warn',
      file: 'CLAUDE.md',
      line: 1,
      message: 'x',
      deadLines: [
        [1, 3],
        [5, 7],
      ],
    };
    const r = reportOf({ 'CLAUDE.md': text }, [file], [whole, stale('CLAUDE.md', 3)]);
    const m = measure(file, text);
    expect(r.totals.deadTokens).toBe(
      deadTokensOf(m, [
        [1, 3],
        [5, 7],
      ]),
    );
    expect(r.totals.deadTokens).toBeGreaterThan(deadTokensOf(m, [[1, 3]]));
    expect(r.totals.deadTokens).toBeLessThan(file.tokens);
  });

  test('stale lines merged per file: not the sum of rounded per-finding numbers', () => {
    // The stale fixture's shape, set to 74 tokens: dead lines of 32, 38 and 39 of 294 characters.
    const lines = ['a'.repeat(15), '', ...[36, 31, 39, 37, 38, 38, 51].map((n) => 'b'.repeat(n))];
    const text = `${lines.join('\n')}\n`;
    expect([...text].length).toBe(294);
    const file = agentFile('AGENTS.md', text, { tokens: 74 });
    const findings = [4, 6, 8].map((l) => stale('AGENTS.md', l));
    const r = reportOf({ 'AGENTS.md': text }, [file], findings);
    expect(r.totals.deadTokens).toBe(Math.round((74 * 109) / 294)); // 27
    expect(r.score).toBe(64);
  });

  test('totals.deadTokens never exceeds alwaysLoadedTokens', () => {
    const a = 'x\ny\n';
    const b = 'z\n';
    const r = reportOf(
      { 'AGENTS.md': a, 'CLAUDE.md': b },
      [agentFile('AGENTS.md', a), agentFile('CLAUDE.md', b)],
      [stale('AGENTS.md', 1), stale('AGENTS.md', 2), stale('CLAUDE.md', 1)],
    );
    expect(r.totals.deadTokens).toBe(r.totals.alwaysLoadedTokens);
    expect(r.score).toBe(0);
  });

  test('deadLines that are just the finding span stay out of the report', () => {
    const text = 'x\n';
    const r = reportOf(
      { 'AGENTS.md': text },
      [agentFile('AGENTS.md', text)],
      [{ ...stale('AGENTS.md', 1), deadTokens: 1 }],
    );
    expect(r.findings[0]).not.toHaveProperty('deadLines');
    expect(JSON.stringify(r)).not.toContain('deadLines');
  });

  // Copilot round 2 on PR #52: a whole copied file's dead sections are not its span, so the
  // formatter needs them to tell which findings share dead lines.
  test('dead ranges other than the span are kept, but only with dead tokens', () => {
    const text = 'a\nb\nc\nd\n';
    const whole = (deadTokens: number): CheckFinding => ({
      ...stale('AGENTS.md', 1),
      rule: 'duplicate/section',
      endLine: 4,
      deadTokens,
      deadLines: [[3, 4]],
    });
    const kept = reportOf({ 'AGENTS.md': text }, [agentFile('AGENTS.md', text)], [whole(2)]);
    expect(kept.findings[0]!.deadLines).toEqual([[3, 4]]);
    const none = reportOf({ 'AGENTS.md': text }, [agentFile('AGENTS.md', text)], [whole(0)]);
    expect(none.findings[0]).not.toHaveProperty('deadLines');
  });

  test('without a reader, findings without dead lines still build (no score input)', () => {
    const r = buildReport('.', [agentFile('AGENTS.md', 'x\n')]);
    expect(r.score).toBe(100);
  });
});

describe('symlinked paths: dead lines count where the text is always loaded', () => {
  const temps: string[] = [];
  afterAll(() => {
    for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  function tree(files: Record<string, string>, links: Record<string, string>): string {
    const dir = mkdtempSync(join(tmpdir(), 'crashdummy-docs-score-'));
    temps.push(dir);
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), text);
    }
    for (const [path, target] of Object.entries(links)) symlinkSync(target, join(dir, path));
    return dir;
  }

  async function jsonReport(dir: string): Promise<DocsReport> {
    let out = '';
    await run(['--format', 'json'], { cwd: dir, stdout: (t) => (out += t), stderr: () => {} });
    return JSON.parse(out) as DocsReport;
  }

  const TESTING_A = `## Testing

Write a failing test first. Run the whole suite before you commit.
Never skip a test to get a build green; fix the cause instead.
Keep tests small and name them after the behaviour they check.
`;
  const TESTING_B = `## Testing

Write a failing test before the fix. Run the full suite before committing.
Do not skip tests to make the build green: fix the underlying cause.
Keep each test small and name it after the behaviour it checks.
`;

  // Copilot on PR #35: the root CLAUDE.md is a symlink to a conditional rule file that repeats
  // an always-loaded rule. The duplicate check merges the two paths (Claude Code loads the copy
  // always through CLAUDE.md), so the copy is dead, but the score read the conditional path's
  // own load and counted nothing.
  test('a dead copy found through a conditional path counts on its always-loaded alias', async () => {
    const dir = tree(
      {
        '.claude/rules/a.md': TESTING_A,
        '.claude/rules/z.md': `---\npaths:\n  - "src/**"\n---\n\n${TESTING_B}`,
      },
      { 'CLAUDE.md': '.claude/rules/z.md' },
    );
    const r = await jsonReport(dir);
    expect(r.files.map((f) => [f.path, f.load])).toEqual([
      ['.claude/rules/a.md', 'always'],
      ['.claude/rules/z.md', 'conditional'],
      ['CLAUDE.md', 'always'],
    ]);
    const dead = r.findings.find((f) => f.file === '.claude/rules/z.md');
    expect(dead?.deadTokens).toBeGreaterThan(0);
    expect(r.totals.deadTokens).toBe(dead!.deadTokens);
    expect(r.score).toBe(scoreOf(r.totals.alwaysLoadedTokens, dead!.deadTokens!));
    expect(r.score).toBeLessThan(100);
  });

  // Copilot round 2 on PR #35: CLAUDE.md is a symlink to a skill whose body repeats an
  // always-loaded rule. The skill path has always-loaded text of its own (its description), so the
  // body's dead lines stayed there and intersected with the description to 0: score 100.
  test('a dead copy in a skill body counts on the alias that loads the whole file', async () => {
    const dir = tree(
      {
        '.claude/rules/a.md': TESTING_A,
        '.claude/skills/z/SKILL.md': `---\nname: z\ndescription: Testing rules for the repo.\n---\n\n${TESTING_B}`,
      },
      { 'CLAUDE.md': '.claude/skills/z/SKILL.md' },
    );
    const r = await jsonReport(dir);
    const skill = r.files.find((f) => f.path === '.claude/skills/z/SKILL.md');
    expect(skill?.descriptionLoad).toBe('always');
    expect(r.files.find((f) => f.path === 'CLAUDE.md')?.load).toBe('always');
    const dead = r.findings.find((f) => f.file === '.claude/skills/z/SKILL.md');
    expect(dead?.deadTokens).toBeGreaterThan(0);
    expect(r.totals.deadTokens).toBe(dead!.deadTokens);
    expect(r.score).toBeLessThan(100);
  });

  test('description and body lines of one skill merge on the whole-file alias', () => {
    const text = '---\ndescription: Uses `a/b`.\n---\n\nBody `c/d`.\n';
    const files = [
      agentFile('.claude/skills/z/SKILL.md', text, {
        harnesses: ['claude-skills'],
        load: 'on-demand',
        descriptionTokens: 4,
        descriptionLoad: 'always',
      }),
      agentFile('CLAUDE.md', text),
    ];
    const group = ['.claude/skills/z/SKILL.md', 'CLAUDE.md'];
    const aliases = new Map(group.map((p) => [p, group]));
    const r = buildReport(
      '.',
      files,
      [stale(group[0]!, 2), stale(group[0]!, 5), stale('CLAUDE.md', 5)],
      () => text,
      aliases,
    );
    expect(r.totals.deadTokens).toBe(
      deadTokensOf(measure(files[1]!, text), [
        [2, 2],
        [5, 5],
      ]),
    );
  });

  // CD-36: each real file counts once in the totals, however many paths reach it.
  test('CLAUDE.md symlinked to AGENTS.md counts once; its dead lines count once', async () => {
    const text = '# Rules\n\nSee `src/gone.ts` for the loader.\n';
    const dir = tree({ 'AGENTS.md': text, 'src/a.ts': '' }, { 'CLAUDE.md': 'AGENTS.md' });
    const r = await jsonReport(dir);
    expect(r.files.map((f) => [f.path, f.load])).toEqual([
      ['AGENTS.md', 'always'],
      ['CLAUDE.md', 'always'],
    ]);
    expect(r.totals.alwaysLoadedTokens).toBe(estimateTokens(text));
    expect(r.findings.map((f) => f.file)).toEqual(['AGENTS.md', 'CLAUDE.md']);
    expect(r.totals.deadTokens).toBe(r.findings[0]!.deadTokens);
    expect(r.score).toBe(scoreOf(estimateTokens(text), r.findings[0]!.deadTokens!));
  });

  test('two symlinked skill folders reaching one skill count its description once', async () => {
    const skill = '---\ndescription: Lint the repo before a commit.\n---\n\nRun the linter.\n';
    const dir = tree({ 'skills/lint/SKILL.md': skill, 'a/.claude/x': '', '.claude/x': '' }, {});
    symlinkSync('../skills', join(dir, '.claude/skills'));
    symlinkSync('../../skills', join(dir, 'a/.claude/skills'));
    const r = await jsonReport(dir);
    expect(r.files.map((f) => [f.path, f.descriptionLoad])).toEqual([
      ['.claude/skills/lint/SKILL.md', 'always'],
      ['a/.claude/skills/lint/SKILL.md', 'conditional'],
    ]);
    const description = r.files[0]!.descriptionTokens!;
    expect(r.totals).toEqual({
      alwaysLoadedTokens: description,
      conditionalTokens: 0,
      onDemandTokens: estimateTokens(skill) - description,
      deadTokens: 0,
    });
  });

  test('the same lines through two paths count once', () => {
    const text = 'x\ny `a/b`\n';
    const files = [
      agentFile('.claude/rules/z.md', text, { load: 'conditional' }),
      agentFile('CLAUDE.md', text),
    ];
    const aliases = new Map([
      ['.claude/rules/z.md', ['.claude/rules/z.md', 'CLAUDE.md']],
      ['CLAUDE.md', ['.claude/rules/z.md', 'CLAUDE.md']],
    ]);
    const r = buildReport(
      '.',
      files,
      [stale('.claude/rules/z.md', 2), stale('CLAUDE.md', 2)],
      () => text,
      aliases,
    );
    expect(r.totals.deadTokens).toBe(deadTokensOf(measure(files[1]!, text), [[2, 2]]));
  });
});
