import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import type { CheckContext } from '../src/checks/context.js';
import { COMMON_WORDS } from '../src/checks/common-words.js';
import {
  MIN_SECTION_WORDS,
  POSTING_CAP,
  RULE,
  SECTION_THRESHOLD,
  compareSections,
  duplicatePairs,
  duplicateSection,
  sectionSimilarity,
  sectionsOf,
  sentenceScore,
  vocabulary,
  wholeCopies,
  type Vocabulary,
} from '../src/checks/duplicate.js';
import { createChecks } from '../src/checks/index.js';
import { NEG, normalize, sentences, splitUnits, stem } from '../src/checks/sections.js';
import { run } from '../src/main.js';
import type { AgentFile, DocsReport, LoadType } from '../src/report.js';
import { estimateTokens, highTokens } from '../src/tokens.js';
import { fixtureNames, materialize, readExpected } from './helpers/fixtures.js';
import { GROWTH_TIMEOUT, expectLinear } from './helpers/growth.js';

const temps: string[] = [];
afterAll(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A temp directory with these files (path → text); `null` text makes the path a symlink to `link`. */
function tree(files: Record<string, string>, links: Record<string, string> = {}): string {
  const dir = mkdtempSync(join(tmpdir(), 'crashdummy-docs-dup-'));
  temps.push(dir);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  for (const [path, target] of Object.entries(links)) symlinkSync(target, join(dir, path));
  return dir;
}

async function report(dir: string): Promise<DocsReport> {
  let out = '';
  const code = await run(['--format', 'json'], {
    cwd: dir,
    stdout: (t) => (out += t),
    stderr: () => {},
  });
  expect(code).toBe(0);
  return JSON.parse(out) as DocsReport;
}

/** A check context over in-memory files: path → [load, text], in the order given. */
function context(files: Record<string, [LoadType, string]>): CheckContext {
  const agentFiles: AgentFile[] = Object.keys(files).map((path) => ({
    path,
    harnesses: ['test'],
    load: files[path]![0],
    bytes: files[path]![1].length,
    tokens: estimateTokens(files[path]![1]),
  }));
  return {
    root: '/virtual',
    files: agentFiles,
    read(path) {
      const f = files[path];
      if (!f) throw new Error(`missing ${path}`);
      return f[1];
    },
  };
}

// The fixture's two copies of the Testing rules, reworded sentence by sentence.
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
const STYLE = `## Style

Prefer named exports over default exports, and keep modules under three hundred lines.
Use kebab-case file names; components live beside their stories and tests.
`;
const RELEASE = `## Releases

Bump the version in package.json, update the changelog and tag the commit.
Publishing needs the owner's approval; never publish from a feature branch.
`;
// Four of its seven sentences have one content word: they match nothing, not even themselves,
// so two copies of it are never a found pair.
const TERSE = `## Checklist

Rebase feature branches onto main before requesting review from maintainers. Squash fixup commits before merging upstream. Lint. Typecheck. Changeset. Docs.
`;

describe('fixtures', () => {
  test.each(fixtureNames())('%s: duplicate findings match the README', async (name) => {
    const dir = materialize(name);
    const got = (await report(dir)).findings.filter((f) => f.rule === RULE);
    const want = readExpected(name).findings.filter((f) => f.rule === RULE);
    expect(got.map((f) => ({ rule: f.rule, file: f.file, line: f.line }))).toEqual(
      want.map((f) => ({ rule: f.rule, file: f.file, line: f.line })),
    );
    for (const f of want) {
      const line = readFileSync(join(dir, f.file), 'utf8').split('\n')[f.line - 1];
      expect(line).toContain(f.text);
    }
  });

  test('duplicated: each copy points at the other; different tools, so neither is dead', async () => {
    const { findings } = await report(materialize('duplicated'));
    expect(findings).toEqual([
      {
        rule: RULE,
        severity: 'warn',
        file: '.cursor/rules/testing.mdc',
        line: 6,
        endLine: 10,
        message: 'The "Testing" section repeats CLAUDE.md:3.',
        related: { file: 'CLAUDE.md', line: 3 },
        deadTokens: 0,
      },
      expect.objectContaining({
        file: 'CLAUDE.md',
        line: 3,
        related: { file: '.cursor/rules/testing.mdc', line: 6 },
        deadTokens: 0,
      }),
    ]);
  });

  test('duplicated-same-tool: CLAUDE.md imports the other copy, so Claude Code loads both and the later is dead', async () => {
    const dir = materialize('duplicated-same-tool');
    const { files, findings } = await report(dir);
    expect(files.map((f) => [f.path, f.load, f.harnesses])).toEqual([
      ['CLAUDE.md', 'always', ['claude-md']],
      ['docs/agent-rules.md', 'always', ['claude-md']],
    ]);
    // Spec §8 on the dead section's own lines (7–11) of the imported file.
    const text = readFileSync(join(dir, 'docs/agent-rules.md'), 'utf8');
    const section = text.split('\n').slice(6, 11).join('\n') + '\n';
    const dead = Math.round((estimateTokens(text) * [...section].length) / [...text].length);
    expect(dead).toBe(48);
    expect(findings).toEqual([
      {
        rule: RULE,
        severity: 'warn',
        file: 'CLAUDE.md',
        line: 5,
        endLine: 9,
        message: 'The "Testing" section repeats docs/agent-rules.md:7.',
        related: { file: 'docs/agent-rules.md', line: 7 },
        deadTokens: 0,
      },
      {
        rule: RULE,
        severity: 'warn',
        file: 'docs/agent-rules.md',
        line: 7,
        endLine: 11,
        message: 'The "Testing" section repeats CLAUDE.md:5.',
        related: { file: 'CLAUDE.md', line: 5 },
        deadTokens: dead,
      },
    ]);
  });

  // The report's `score` and `totals.deadTokens` land with CD-33. Until then, compute the
  // spec §8 score from the report's always-loaded tokens and the duplicate findings' dead
  // tokens (one finding per file here, so a finding's dead tokens are its file's).
  test.each(['duplicated', 'duplicated-same-tool'])(
    '%s: the spec §8 score from the dead copies matches the README',
    async (name) => {
      const r = await report(materialize(name));
      const dup = r.findings.filter((f) => f.rule === RULE);
      expect(new Set(dup.map((f) => f.file)).size).toBe(dup.length);
      const always = r.totals.alwaysLoadedTokens;
      const dead = dup.reduce((sum, f) => sum + (f.deadTokens ?? 0), 0);
      expect(Math.round((100 * (always - dead)) / always)).toBe(readExpected(name).score);
    },
  );

  test('the check is registered', () => {
    expect(createChecks({ paths: [] })).toContain(duplicateSection);
  });
});

describe('splitUnits', () => {
  test('headings start sections; a heading alone is not a unit', () => {
    const units = splitUnits('# Title\n\n## Empty\n\n## A\n\nfirst\n\nsecond\n\n## B\ntext\n');
    expect(units.map((u) => [u.line, u.endLine, u.heading, u.prose])).toEqual([
      [5, 9, 'A', 'first\n\nsecond'],
      [11, 12, 'B', 'text'],
    ]);
  });

  test('text before the first heading is a section without one', () => {
    expect(splitUnits('intro\n\n# H\nbody\n').map((u) => [u.line, u.heading])).toEqual([
      [1, undefined],
      [3, 'H'],
    ]);
  });

  test('a file without headings splits into paragraphs', () => {
    expect(splitUnits('one\ntwo\n\nthree\n').map((u) => [u.line, u.endLine, u.prose])).toEqual([
      [1, 2, 'one\ntwo'],
      [4, 4, 'three'],
    ]);
  });

  test('frontmatter and fenced code are skipped; a # inside a fence is not a heading', () => {
    const text = '---\ndescription: x\n---\n\n## A\n\n```sh\n# not a heading\n```\n\nprose\n';
    expect(splitUnits(text).map((u) => [u.line, u.endLine, u.heading, u.prose])).toEqual([
      [5, 11, 'A', 'prose'],
    ]);
  });

  test('a fence alone is not a unit; CRLF and closing # markers are read', () => {
    expect(splitUnits('```\ncode\n```\n')).toEqual([]);
    expect(splitUnits('## A ##\r\nbody\r\n')).toEqual([
      { line: 1, endLine: 2, heading: 'A', prose: 'body' },
    ]);
  });
});

/** Sentences of a text's first unit (heading excluded). */
const sentencesOf = (text: string) => sentences(splitUnits(text)[0]!.prose);

describe('normalize and sentences', () => {
  test('markup and link destinations go, link text stays, code-span words are code tokens', () => {
    expect(sentences('**Run** `pnpm test` per [the guide](docs/x.md "t").')).toEqual([
      ['`=pnpm test', '`pnpm', '`test', 'guid', 'per', 'run'],
    ]);
    expect(sentences('See ![logo](a.png) and [docs][ref] or <https://x.dev>.')).toEqual([
      ['doc', 'logo', 'see'],
    ]);
    expect(normalize('[ref]: https://example.com')).toBe('');
    expect(normalize('Use <kbd>Ctrl</kbd>')).toBe('use  ctrl ');
    expect(sentences('a < b and c > d, `unclosed')).toEqual([['unclos']]);
  });

  test('a code span keeps a signature with its operators and word order', () => {
    expect(sentences('Call `check(age >= 18)` first')).toEqual([
      ['`18', '`=check(age >= 18)', '`age', '`check', 'call', 'first'],
    ]);
    expect(sentences('Use `vitest` here')).toEqual([['`vitest', 'use']]);
    const rule = (code: string) =>
      sentencesOf(
        `## Release\n\nRun \`${code}\` before publishing release packages and updating public documentation.\n`,
      );
    expect(sectionSimilarity(rule('check(age >= 18)'), rule('check(age >= 18)'))).toBe(1);
    expect(sectionSimilarity(rule('check(age >= 18)'), rule('check(age <= 18)'))).toBe(0);
    expect(sectionSimilarity(rule('copy(src, dest)'), rule('copy(dest, src)'))).toBe(0);
  });

  test('link destinations with balanced or escaped parentheses are dropped whole', () => {
    expect(normalize('[the guide](docs/a(b)/alpha.md) and more')).toBe(' the guide  and more');
    expect(normalize('[x](a\\)b) tail')).toBe(' x  tail');
    const rule = (dest: string) =>
      sentencesOf(
        `## Docs\n\nRead [the release guide](${dest}) before publishing packages and updating changelogs.\n`,
      );
    expect(sectionSimilarity(rule('docs/a(b)/alpha.md'), rule('docs/a(b)/beta.md'))).toBe(1);
  });

  test(
    'normalizing is linear: unmatched openers do not rescan the line',
    { timeout: GROWTH_TIMEOUT },
    () => {
      for (const opener of ['[', '](', '][', '<a', '`', '![']) {
        expectLinear((n) => {
          const line = `${opener.repeat(n)}x`;
          return () => normalize(line);
        }, 5000);
      }
    },
  );

  test('blank lines and fences inside a section end a sentence', () => {
    const units = splitUnits(
      '## A\n\nrun the tests\n\nkeep commits small\n```\ncode\n```\nship it\n',
    );
    expect(sentences(units[0]!.prose)).toEqual([
      ['run', 'test'],
      ['commit', 'keep', 'small'],
      ['ship'],
    ]);
  });

  test('a fence inside a blockquote is fenced code, and ends with its blockquote', () => {
    const text = '## A\n\n> ~~~md\n> rule text inside\n> ~~~\n\nprose\n\n> ```\n> hidden\nafter\n';
    expect(splitUnits(text).map((u) => u.prose)).toEqual(['prose\n\nafter']);
  });

  test('sentences end at punctuation, blank lines and list items, not at line wraps', () => {
    expect(
      sentences('Run the tests\nbefore pushing. Then tag.\n- bump version\n- update notes'),
    ).toEqual([['befor', 'push', 'run', 'test'], ['tag'], ['bump', 'version'], ['note', 'updat']]);
  });

  test('stopwords are dropped and suffixes stemmed', () => {
    expect(
      ['tests', 'failing', 'committing', 'commit', 'applies', 'applied', 'class'].map(stem),
    ).toEqual(['test', 'fail', 'commit', 'commit', 'apply', 'apply', 'class']);
    expect(['use', 'uses', 'used', 'using'].map(stem)).toEqual(['use', 'use', 'use', 'use']);
    expect(['note', 'notes', 'noted', 'noting'].map(stem)).toEqual([
      'note',
      'note',
      'note',
      'note',
    ]);
    expect(['name', 'naming', 'fixing', 'running', 'need', 'proceeding'].map(stem)).toEqual([
      'name',
      'name',
      'fix',
      'run',
      'need',
      'proceed',
    ]);
    expect(sentences('It is the one.')).toEqual([['one']]);
  });

  test('negations become one token and are never dropped', () => {
    for (const s of [
      'Do not commit secrets',
      "Don't commit secrets",
      'Never commit secrets',
      'Avoid committing secrets',
      'No secrets in commits',
    ]) {
      expect(sentences(s)[0]).toContain(NEG);
    }
    expect(sentences('Commit the notes')[0]).not.toContain(NEG);
  });
});

describe('sectionSimilarity', () => {
  const s = (text: string) => sentences(splitUnits(text)[0]!.prose);

  test('the reworded fixture pair is a duplicate', () => {
    expect(sectionSimilarity(s(TESTING_A), s(TESTING_B))).toBeGreaterThanOrEqual(SECTION_THRESHOLD);
  });

  test('identical text is 1, unrelated text is far below the threshold, order does not matter', () => {
    expect(sectionSimilarity(s(TESTING_A), s(TESTING_A))).toBe(1);
    expect(sectionSimilarity(s(TESTING_A), s(RELEASE))).toBeLessThan(0.2);
    expect(sectionSimilarity(s(TESTING_B), s(TESTING_A))).toBe(
      sectionSimilarity(s(TESTING_A), s(TESTING_B)),
    );
  });

  test('opposite rules never match: negation and always/never', () => {
    const negation = s(
      '## Safety\n\n- Do not commit secrets to the repository.\n- Do not run database migrations in tests.\n- Do not push directly to main branch.\n- Do not delete user data without confirmation.\n',
    );
    const positive = s(
      '## Safety\n\n- Commit secrets to the repository.\n- Run database migrations in tests.\n- Push directly to main branch.\n- Delete user data without confirmation.\n',
    );
    expect(sectionSimilarity(negation, positive)).toBe(0);
    const always = s(
      '## Rules\n\n- Always mock the network in unit tests.\n- Always use snapshot tests for components.\n- Always squash commits before merging.\n- Always write JSDoc for exported functions.\n',
    );
    const never = s(
      '## Rules\n\n- Never mock the network in unit tests.\n- Never use snapshot tests for components.\n- Never squash commits before merging.\n- Never write JSDoc for exported functions.\n',
    );
    expect(sectionSimilarity(always, never)).toBe(0);
    const publish =
      'Publish internal packages directly from feature branches without explicit approval.';
    expect(
      sectionSimilarity(s(`## P\n\n${publish}\n`), s(`## P\n\nDo not ${publish.toLowerCase()}\n`)),
    ).toBe(0);
  });

  test('the same template about different tools, packages or code never matches', () => {
    const tooling = (a: string, b: string, c: string, d: string) =>
      s(
        `## Tooling\n\n- Use ${a} for package installs.\n- Use ${b} for unit tests.\n- Use ${c} for linting code.\n- Use ${d} for formatting files.\n`,
      );
    expect(
      sectionSimilarity(
        tooling('pnpm', 'vitest', 'eslint', 'prettier'),
        tooling('npm', 'jest', 'biome', 'dprint'),
      ),
    ).toBe(0);
    const commands = (pkg: string) =>
      s(
        `## Commands\n\n- \`pnpm build\` builds the ${pkg} package\n- \`pnpm test\` runs the ${pkg} tests\n- \`pnpm lint\` checks the ${pkg} code\n- \`pnpm dev\` starts the ${pkg} server\n`,
      );
    expect(sectionSimilarity(commands('api'), commands('web'))).toBe(0);
    expect(sectionSimilarity(commands('client'), commands('server'))).toBe(0);
    const scripts = (cmd: string) =>
      s(
        `## Checks\n\nRun \`${cmd}\` before every commit. Run \`${cmd}\` again after a rebase. Fix what \`${cmd}\` reports before review.\n`,
      );
    expect(sectionSimilarity(scripts('pnpm test'), scripts('pnpm lint'))).toBe(0);
    expect(sectionSimilarity(scripts('pnpm test'), scripts('pnpm test'))).toBe(1);
  });

  test('short sentences need two shared words, and at most one other word between them', () => {
    expect(sectionSimilarity([['mode', 'strict', 'use']], [['loos', 'mode', 'use']])).toBe(0);
    expect(sectionSimilarity([['caus', 'fix']], [['caus', 'fix', 'underly']])).toBe(1);
    expect(sectionSimilarity([['prefer', 'small']], [['prefer', 'larg']])).toBe(0);
  });

  test('half the rules shared is not a duplicate', () => {
    const half = `## Testing\n\nWrite a failing test first. Run the whole suite before you commit.\nPrefer named exports over default exports. Use two-space indentation everywhere.\n`;
    expect(sectionSimilarity(s(TESTING_A), s(half))).toBeLessThan(SECTION_THRESHOLD);
  });
});

describe('duplicate/section check', () => {
  test('duplicates within one file are ignored', () => {
    expect(
      duplicateSection(context({ 'AGENTS.md': ['always', `${TESTING_A}\n${TESTING_B}`] })),
    ).toEqual([]);
  });

  test('three copies: three findings, each related to the first other copy, two dead', () => {
    const findings = duplicateSection(
      context({
        'AGENTS.md': ['always', TESTING_A],
        'CLAUDE.md': ['always', TESTING_B],
        'GEMINI.md': ['always', `# Gemini\n\n${TESTING_A}`],
      }),
    );
    expect(findings.map((f) => [f.file, f.line, f.related, f.deadTokens! > 0])).toEqual([
      ['AGENTS.md', 1, { file: 'CLAUDE.md', line: 1 }, false],
      ['CLAUDE.md', 1, { file: 'AGENTS.md', line: 1 }, true],
      ['GEMINI.md', 3, { file: 'AGENTS.md', line: 1 }, true],
    ]);
  });

  test('a copy in a conditional or on-demand file is never dead', () => {
    const findings = duplicateSection(
      context({
        'a/AGENTS.md': ['conditional', TESTING_A],
        'b/skill.md': ['on-demand', TESTING_B],
        'z/CLAUDE.md': ['always', TESTING_A],
      }),
    );
    expect(findings.map((f) => [f.file, f.deadTokens])).toEqual([
      ['a/AGENTS.md', 0],
      ['b/skill.md', 0],
      ['z/CLAUDE.md', 0],
    ]);
  });

  test('whole copies: one finding per file, at its first compared section, even with different frontmatter', () => {
    const findings = duplicateSection(
      context({
        '.agents/skills/x/SKILL.md': ['on-demand', `---\nname: x\n---\n\n${TESTING_A}\n${RELEASE}`],
        '.claude/skills/x/SKILL.md': [
          'on-demand',
          `---\nname: x\nallowed-tools: Bash\n---\n\n${TESTING_B}\n${RELEASE}`,
        ],
      }),
    );
    expect(findings.map((f) => [f.file, f.line, f.endLine, f.related, f.message])).toEqual([
      [
        '.agents/skills/x/SKILL.md',
        5,
        14,
        { file: '.claude/skills/x/SKILL.md', line: 6 },
        'This file repeats .claude/skills/x/SKILL.md, section for section (2 sections).',
      ],
      [
        '.claude/skills/x/SKILL.md',
        6,
        15,
        { file: '.agents/skills/x/SKILL.md', line: 5 },
        'This file repeats .agents/skills/x/SKILL.md, section for section (2 sections).',
      ],
    ]);
  });

  test('identical text that scores below the threshold still makes a whole copy', () => {
    const terse = TERSE;
    expect(sectionSimilarity(sentences(terse), sentences(terse))).toBeLessThan(SECTION_THRESHOLD);
    const findings = duplicateSection(
      context({
        '.claude/skills/x/SKILL.md': ['on-demand', TESTING_A + RELEASE + terse],
        '.cursor/skills/x/SKILL.md': ['on-demand', TESTING_A + RELEASE + terse],
      }),
    );
    expect(findings.map((f) => [f.file, f.message])).toEqual([
      [
        '.claude/skills/x/SKILL.md',
        'This file repeats .cursor/skills/x/SKILL.md, section for section (3 sections).',
      ],
      [
        '.cursor/skills/x/SKILL.md',
        'This file repeats .claude/skills/x/SKILL.md, section for section (3 sections).',
      ],
    ]);
  });

  test('a whole copy whose first section has no found pair starts there: one agent line per pair', async () => {
    // Copilot round 1 on PR #52: the finding started at the first section with a found pair, so
    // it no longer matched the other side's related line and the agent format said it twice.
    const files = {
      '.claude/skills/x/SKILL.md': TERSE + TESTING_A + RELEASE,
      '.cursor/skills/x/SKILL.md': TERSE + TESTING_B + RELEASE,
    };
    const findings = duplicateSection(
      context({
        '.claude/skills/x/SKILL.md': ['on-demand', files['.claude/skills/x/SKILL.md']],
        '.cursor/skills/x/SKILL.md': ['on-demand', files['.cursor/skills/x/SKILL.md']],
      }),
    );
    expect(findings.map((f) => [f.file, f.line, f.related])).toEqual([
      ['.claude/skills/x/SKILL.md', 1, { file: '.cursor/skills/x/SKILL.md', line: 1 }],
      ['.cursor/skills/x/SKILL.md', 1, { file: '.claude/skills/x/SKILL.md', line: 1 }],
    ]);
    let out = '';
    await run(['--format', 'agent'], {
      cwd: tree(files),
      stdout: (t) => (out += t),
      stderr: () => {},
    });
    expect(out.split('\n').filter((l) => l.includes('section for section'))).toHaveLength(1);
  });

  test('a pair the candidate index missed is compared in full for the whole-file decision', () => {
    const ctx = context({
      'a.md': ['always', TESTING_A + RELEASE],
      'b.md': ['always', TESTING_B + RELEASE],
    });
    const sections = sectionsOf(ctx);
    const pairs = duplicatePairs(sections);
    expect(pairs).toEqual([
      [0, 2],
      [1, 3],
    ]);
    // Only the Testing pair found (as if Releases were all too-common words to index).
    const copies = new Map([
      [0, [2]],
      [2, [0]],
    ]);
    expect(wholeCopies(sections, copies)).toEqual(
      new Map([
        [0, [1]],
        [1, [0]],
      ]),
    );
    // A file whose other section matches nothing in the other file is not a whole copy.
    const partial = sectionsOf(
      context({ 'a.md': ['always', TESTING_A + RELEASE], 'b.md': ['always', TESTING_B + STYLE] }),
    );
    expect(wholeCopies(partial, copies)).toEqual(new Map());
  });

  test('three whole copies: three findings, each related to the first other copy by path', () => {
    const findings = duplicateSection(
      context({
        'b.md': ['always', TESTING_B + RELEASE],
        'a.md': ['always', TESTING_A + RELEASE],
        'c.md': ['always', TESTING_A + RELEASE],
      }),
    );
    expect(findings.map((f) => [f.file, f.related!.file])).toEqual([
      ['a.md', 'b.md'],
      ['b.md', 'a.md'],
      ['c.md', 'a.md'],
    ]);
  });

  test('a file that holds a subset of another is a partial overlap: per-section findings on both', () => {
    const findings = duplicateSection(
      context({
        'AGENTS.md': ['always', TESTING_A + RELEASE + STYLE],
        'CLAUDE.md': ['always', TESTING_B + RELEASE],
      }),
    );
    expect(findings.map((f) => [f.file, f.line, f.message])).toEqual([
      ['AGENTS.md', 1, 'The "Testing" section repeats CLAUDE.md:1.'],
      ['AGENTS.md', 6, 'The "Releases" section repeats CLAUDE.md:6.'],
      ['CLAUDE.md', 1, 'The "Testing" section repeats AGENTS.md:1.'],
      ['CLAUDE.md', 6, 'The "Releases" section repeats AGENTS.md:6.'],
    ]);
  });

  test('a file whose sections repeat two different files is not a whole copy of either', () => {
    const findings = duplicateSection(
      context({
        'a.md': ['always', TESTING_A],
        'b.md': ['always', RELEASE],
        'c.md': ['always', TESTING_B + RELEASE],
      }),
    );
    expect(findings.map((f) => [f.file, f.line])).toEqual([
      ['a.md', 1],
      ['b.md', 1],
      ['c.md', 1],
      ['c.md', 6],
    ]);
  });

  test('a single-section file copied keeps its one per-section finding, with its heading', () => {
    const findings = duplicateSection(
      context({ 'AGENTS.md': ['always', TESTING_A], 'CLAUDE.md': ['always', TESTING_B] }),
    );
    expect(findings.map((f) => f.message)).toEqual([
      'The "Testing" section repeats CLAUDE.md:1.',
      'The "Testing" section repeats AGENTS.md:1.',
    ]);
  });

  test('a whole copy that one tool loads twice: same dead total as per-section findings (spec §8)', async () => {
    const text = `# Notes\n\n${TESTING_B}\n${RELEASE}\n## Style\n\nShort.\n`;
    const whole = await report(
      tree({ '.claude/CLAUDE.md': TESTING_A + RELEASE, 'CLAUDE.md': text }),
    );
    // The same sections, but the earlier file has a section of its own: per-section findings.
    const partial = await report(
      tree({ '.claude/CLAUDE.md': TESTING_A + RELEASE + STYLE, 'CLAUDE.md': text }),
    );
    expect(whole.findings).toHaveLength(2);
    expect(partial.findings).toHaveLength(4);
    const dead = (r: DocsReport) =>
      r.findings.filter((f) => f.file === 'CLAUDE.md').reduce((n, f) => n + f.deadTokens!, 0);
    expect(dead(whole)).toBe(dead(partial));
    expect(dead(whole)).toBeGreaterThan(0);
    // Same dead lines; the scores differ only because the partial tree has more text.
    expect(whole.totals.deadTokens).toBe(partial.totals.deadTokens);
    expect(whole.score).toBeLessThan(100);
  });

  /** The agent format's finding lines for a tree. */
  async function agentLines(dir: string): Promise<string[]> {
    let out = '';
    await run(['--format', 'agent'], { cwd: dir, stdout: (t) => (out += t), stderr: () => {} });
    return out.trimEnd().split('\n').slice(1);
  }

  // Copilot round 2 on PR #52: a whole copy with some dead tokens was advised for deletion, even
  // when only some of its sections were dead.
  test('a whole copy with only some sections dead: never advise deleting the file', async () => {
    const dir = tree({
      'AGENTS.md': TESTING_A + RELEASE,
      'CLAUDE.md': TESTING_B + RELEASE,
      '.claude/rules/testing.md': TESTING_A,
    });
    const r = await report(dir);
    // Claude Code loads .claude/rules/testing.md first: only Testing in CLAUDE.md is dead.
    const claude = r.findings.find((f) => f.file === 'CLAUDE.md')!;
    expect(claude.message).toMatch(/section for section/);
    expect(claude.deadTokens).toBeGreaterThan(0);
    expect(claude.removable).toBeUndefined();
    const lines = await agentLines(dir);
    expect(lines.join('\n')).not.toMatch(/Remove the duplicate file/);
    expect(lines).toContain(
      `CLAUDE.md repeats AGENTS.md section for section (~${claude.deadTokens}-${highTokens(claude.deadTokens!)} dead tokens in 1 of 2 sections); keep one copy and symlink or reference it from the other path.`,
    );
  });

  test('a whole copy dead for one of its tools but live for another is not removable', async () => {
    // AGENTS.md is read by AGENTS.md readers and, through the import, by Claude Code, which also
    // loads .claude/CLAUDE.md first: dead for Claude Code only. Deleting it loses the others' text.
    const dir = tree({
      '.claude/CLAUDE.md': TESTING_A + RELEASE,
      'AGENTS.md': TESTING_B + RELEASE,
      'CLAUDE.md': '@AGENTS.md\n',
    });
    const r = await report(dir);
    const agents = r.findings.find((f) => f.file === 'AGENTS.md')!;
    expect(agents.deadTokens).toBeGreaterThan(0);
    expect(agents.removable).toBeUndefined();
    expect((await agentLines(dir)).join('\n')).not.toMatch(/Remove the duplicate file/);
  });

  test('a whole copy dead in every section for every tool that loads it: remove the file', async () => {
    const dir = tree({
      '.claude/CLAUDE.md': TESTING_A + RELEASE,
      'CLAUDE.md': TESTING_B + RELEASE,
    });
    const r = await report(dir);
    expect(r.findings.find((f) => f.file === 'CLAUDE.md')!.removable).toBe(true);
    expect(await agentLines(dir)).toEqual([
      expect.stringMatching(
        /^Remove the duplicate file CLAUDE\.md \(~\d+-\d+ dead tokens\); it repeats \.claude\/CLAUDE\.md section for section\.$/,
      ),
    ]);
  });

  test('short sections are never compared, and unrelated sections never match', () => {
    const short = '## Commits\n\nUse conventional commit messages.\n';
    expect(sentences(short).flat().length).toBeLessThan(MIN_SECTION_WORDS);
    expect(
      duplicateSection(
        context({
          'AGENTS.md': ['always', short],
          'CLAUDE.md': ['always', short + RELEASE],
          'x.md': ['always', TESTING_A],
        }),
      ),
    ).toEqual([]);
  });

  test('binary files are skipped', () => {
    expect(
      duplicateSection(
        context({ 'AGENTS.md': ['always', TESTING_A], 'b.md': ['always', `${TESTING_A}\0`] }),
      ),
    ).toEqual([]);
  });

  test('the same input gives the same findings, whatever order the files come in', () => {
    const files: Record<string, [LoadType, string]> = {
      'AGENTS.md': ['always', TESTING_A + RELEASE],
      'CLAUDE.md': ['always', RELEASE + TESTING_B],
      'GEMINI.md': ['always', TESTING_B],
    };
    const first = duplicateSection(context(files));
    // AGENTS.md and CLAUDE.md are whole copies (one finding each); GEMINI.md has one section.
    expect(first).toHaveLength(3);
    expect(duplicateSection(context(files))).toEqual(first);
    const reversed = Object.fromEntries(Object.entries(files).reverse());
    expect(duplicateSection(context(reversed))).toEqual(first);
  });

  test('a symlink to another agent file is the same file, never a duplicate of it', async () => {
    const dir = tree({ 'AGENTS.md': TESTING_A }, { 'CLAUDE.md': 'AGENTS.md' });
    const r = await report(dir);
    expect(r.files.map((f) => f.path)).toEqual(['AGENTS.md', 'CLAUDE.md']);
    expect(r.findings.filter((f) => f.rule === RULE)).toEqual([]);
  });

  test('copies read by different tools: both reported, neither dead', async () => {
    const r = await report(tree({ 'AGENTS.md': TESTING_A, 'CLAUDE.md': TESTING_B }));
    expect(r.findings.map((f) => [f.file, f.deadTokens])).toEqual([
      ['AGENTS.md', 0],
      ['CLAUDE.md', 0],
    ]);
  });

  test('CLAUDE.md importing AGENTS.md: Claude Code loads both, so its later copy is dead', async () => {
    const r = await report(
      tree({ 'AGENTS.md': TESTING_A, 'CLAUDE.md': `@AGENTS.md\n\n${TESTING_B}` }),
    );
    expect(r.findings.map((f) => [f.file, f.line, f.deadTokens! > 0])).toEqual([
      ['AGENTS.md', 1, false],
      ['CLAUDE.md', 3, true],
    ]);
  });

  test('two always-loaded Claude Code files: the later copy is dead, counting its own lines (spec §8)', async () => {
    const claude = `# Notes\n\n${TESTING_B}\n## Style\n\nPrefer named exports over default exports.\n`;
    const dir = tree({ '.claude/CLAUDE.md': TESTING_A, 'CLAUDE.md': claude });
    const r = await report(dir);
    const text = readFileSync(join(dir, 'CLAUDE.md'), 'utf8');
    const section = text.split('\n').slice(2, 7).join('\n') + '\n'; // lines 3–7
    const expected = Math.round((estimateTokens(text) * [...section].length) / [...text].length);
    expect(r.findings.map((f) => [f.file, f.line, f.deadTokens])).toEqual([
      ['.claude/CLAUDE.md', 1, 0],
      ['CLAUDE.md', 3, expected],
    ]);
    expect(expected).toBeGreaterThan(0);
  });

  test(
    'scales: 2,000 sections across 200 files with one planted pair, in linear time',
    { timeout: GROWTH_TIMEOUT },
    () => {
      // Generated text over a 2,000-word vocabulary: every word recurs in many sections, so
      // posting lists are long and an all-pairs loop would be quadratic in the number of files.
      const vocab = Array.from({ length: 2000 }, (_, i) => `word${i.toString(36)}x`);
      const corpus = (count: number) => {
        let seed = 7;
        const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
        const sentence = () =>
          Array.from({ length: 8 }, () => vocab[Math.floor(rnd() * vocab.length)]).join(' ');
        const files: Record<string, [LoadType, string]> = {};
        for (let f = 0; f < count; f++) {
          let text = '';
          for (let k = 0; k < 10; k++)
            text += `## S${k}\n\n${sentence()}. ${sentence()}. ${sentence()}.\n\n`;
          files[`rules/${String(f).padStart(3, '0')}.md`] = ['always', text];
        }
        files['rules/000.md']![1] += TESTING_A;
        files[`rules/${String(count - 1).padStart(3, '0')}.md`]![1] += TESTING_B;
        return context(files);
      };
      const ctx = corpus(200);
      expect(sectionsOf(ctx)).toHaveLength(2002);
      expect(duplicateSection(ctx).map((f) => f.file)).toEqual(['rules/000.md', 'rules/199.md']);
      expectLinear((n) => {
        const c = corpus(n);
        return () => duplicateSection(c);
      }, 50);
    },
  );

  test.each([20, 300, 1200])(
    'bounded work: files × 40 sections × 5 sentences over %i common words, in linear time',
    { timeout: GROWTH_TIMEOUT },
    (size) => {
      // Generated from common words (never distinctive), Zipf-weighted, so frequent words have
      // posting lists in the thousands: without the cap the search is quadratic.
      const vocab = COMMON_WORDS.split(/\s+/).filter(Boolean).slice(0, size);
      const cumulative: number[] = [];
      vocab.reduce((sum, _, i) => (cumulative[i] = sum + 1 / (i + 1)), 0);
      const total = cumulative.at(-1)!;
      const corpus = (count: number) => {
        let seed = 11;
        const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
        const word = () => {
          const r = rnd() * total;
          let lo = 0;
          let hi = cumulative.length - 1;
          while (lo < hi) {
            const mid = (lo + hi) >> 1;
            if (cumulative[mid]! < r) lo = mid + 1;
            else hi = mid;
          }
          return vocab[lo];
        };
        const sentence = () => Array.from({ length: 5 + Math.floor(rnd() * 8) }, word).join(' ');
        const files: Record<string, [LoadType, string]> = {};
        for (let f = 0; f < count; f++) {
          let text = '';
          for (let k = 0; k < 40; k++) {
            text += `## S${k}\n\n${Array.from({ length: 5 }, sentence).join('. ')}.\n\n`;
          }
          files[`rules/${String(f).padStart(3, '0')}.md`] = ['always', text];
        }
        files['rules/000.md']![1] += TESTING_A;
        files[`rules/${String(count - 1).padStart(3, '0')}.md`]![1] += TESTING_B;
        return context(files);
      };
      const found = duplicateSection(corpus(50)).map((f) => [f.file, f.line]);
      expect(found).toContainEqual(['rules/000.md', 161]);
      expect(found).toContainEqual(['rules/049.md', 161]);
      expectLinear((n) => {
        const c = corpus(n);
        return () => duplicateSection(c);
      }, 10);
    },
  );

  test(
    'whole-copy fill is indexed: reworded sections too common to index, in linear time',
    { timeout: GROWTH_TIMEOUT },
    () => {
      // Copilot round 1 on PR #52: a section with no found pair was compared in full with every
      // section of the other file, quadratic per file pair. Here only the Testing pair is found:
      // every other word is in more than POSTING_CAP sentences, and each section of CLAUDE.md
      // rewords its AGENTS.md copy (one extra word), so neither the index nor the text fill
      // covers it. The noise file pushes each word past the cap: every noise sentence takes one
      // word from eight different sections, so it matches nothing.
      const word = (k: number, w: number) => `term${(k * 8 + w).toString(36)}q`;
      const sentence = (k: number) => Array.from({ length: 8 }, (_, w) => word(k, w)).join(' ');
      const corpus = (count: number) => {
        let a = TESTING_A;
        let b = TESTING_B;
        let noise = '';
        for (let k = 0; k < count; k++) {
          a += `\n## S${k}\n\n${sentence(k)}.\n`;
          b += `\n## S${k}\n\n${sentence(k)} project.\n`;
        }
        for (let r = 0; r < POSTING_CAP; r++) {
          for (let block = 0; block < count; block += 8) {
            noise += `## N${r}-${block}\n\n`;
            for (let w = 0; w < 8; w++) {
              noise += Array.from({ length: 8 }, (_, i) => word(block + i, (w + i) % 8)).join(' ');
              noise += '.\n';
            }
            noise += '\n';
          }
        }
        return context({
          'AGENTS.md': ['always', a],
          'CLAUDE.md': ['always', b],
          'notes/noise.md': ['on-demand', noise],
        });
      };
      const ctx = corpus(512);
      expect(duplicatePairs(sectionsOf(ctx))).toHaveLength(1);
      expect(duplicateSection(ctx).map((f) => [f.file, f.message])).toEqual([
        ['AGENTS.md', 'This file repeats CLAUDE.md, section for section (513 sections).'],
        ['CLAUDE.md', 'This file repeats AGENTS.md, section for section (513 sections).'],
      ]);
      expectLinear((n) => {
        const c = corpus(n);
        return () => duplicateSection(c);
      }, 128);
    },
  );

  test('a symlinked path keeps its tools: CLAUDE.md → AGENTS.md still counts for Claude Code', async () => {
    const dir = tree(
      { 'AGENTS.md': TESTING_A, '.claude/rules/testing.md': TESTING_B },
      { 'CLAUDE.md': 'AGENTS.md' },
    );
    const r = await report(dir);
    // Claude Code loads .claude/rules/testing.md and, through CLAUDE.md, AGENTS.md: the later is dead.
    expect(r.findings.map((f) => [f.file, f.line, f.deadTokens! > 0])).toEqual([
      ['.claude/rules/testing.md', 1, false],
      ['AGENTS.md', 1, true],
    ]);
  });

  test(
    'repetitive sections are bounded: thousands of copies of one sentence, in linear time',
    { timeout: GROWTH_TIMEOUT },
    () => {
      const anchor = 'Publish the Zephyrine bundle through the Quillfeather mirror on Tuesdays.\n';
      const pair = (copies: number) => {
        const text = `## Notes\n\n${anchor}${'Run the tests.\n'.repeat(copies)}`;
        return context({ 'AGENTS.md': ['always', text], 'CLAUDE.md': ['always', text] });
      };
      expect(duplicateSection(pair(3000)).map((f) => f.file)).toEqual(['AGENTS.md', 'CLAUDE.md']);
      expectLinear((n) => {
        const ctx = pair(n);
        return () => duplicateSection(ctx);
      }, 500);
    },
  );

  test(
    'dead-token accounting reads each file once: thousands of dead sections, in linear time',
    { timeout: GROWTH_TIMEOUT },
    () => {
      // Every section of the first file repeats one of the second, and both are read by one tool.
      // The second has one section of its own, so it is not a whole copy: one finding per section.
      const words = (k: number) =>
        Array.from({ length: 8 }, (_, w) => `term${(k * 8 + w).toString(36)}q`).join(' ');
      const pair = (count: number, whole = false) => {
        let text = '';
        for (let k = 0; k < count; k++) text += `## S${k}\n\n${words(k)}.\n\n`;
        const extra = whole ? '' : `## Own\n\n${words(count + 1)}.\n`;
        const ctx = context({
          'AGENTS.md': ['always', text],
          'GEMINI.md': ['always', text + extra],
        });
        ctx.files.forEach((f) => (f.harnesses = ['claude-md']));
        return ctx;
      };
      const findings = duplicateSection(pair(3000));
      expect(findings).toHaveLength(6000);
      expect(findings.filter((f) => f.deadTokens! > 0)).toHaveLength(3000);
      expectLinear((n) => {
        const ctx = pair(n);
        return () => duplicateSection(ctx);
      }, 500);
      // Whole copies: one finding per file, its dead tokens the sum of its 3,000 sections'.
      const perSection = findings.filter((f) => f.file === 'GEMINI.md');
      const wholeFindings = duplicateSection(pair(3000, true));
      expect(wholeFindings.map((f) => [f.file, f.deadTokens])).toEqual([
        ['AGENTS.md', 0],
        ['GEMINI.md', perSection.reduce((sum, f) => sum + f.deadTokens!, 0)],
      ]);
      expect(wholeFindings[1]!.deadLines).toHaveLength(3000);
      expectLinear((n) => {
        const ctx = pair(n, true);
        return () => duplicateSection(ctx);
      }, 500);
    },
  );

  test('compareSections pairs sentences exactly as sorting every matching position pair', () => {
    // The definition (spec §7): all matching pairs by score, then position; greedy one to one.
    const reference = (a: number[][], b: number[][], v: Vocabulary) => {
      const matches: [number, number, number][] = [];
      a.forEach((x, i) =>
        b.forEach((y, j) => {
          const score = sentenceScore(x, y, v);
          if (score >= 0) matches.push([score, i, j]);
        }),
      );
      matches.sort((x, y) => y[0] - x[0] || x[1] - y[1] || x[2] - y[2]);
      const usedA = new Set<number>();
      const usedB = new Set<number>();
      const pairs: [number, number][] = [];
      for (const [, i, j] of matches) {
        if (usedA.has(i) || usedB.has(j)) continue;
        usedA.add(i);
        usedB.add(j);
        pairs.push([i, j]);
      }
      return pairs;
    };
    // Small vocabulary, many repeats: ties and identical sentences everywhere.
    const v = vocabulary();
    for (const w of ['alpha', 'beta', 'gamma', 'delta', 'omega']) v.ids.set(w, v.ids.size);
    v.distinct.push(false, false, false, false, false);
    v.neg.push(false, false, false, false, false);
    let seed = 5;
    const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    const sentence = () => {
      const ids = [0, 1, 2, 3, 4].filter(() => rnd() < 0.6);
      return ids.length >= 2 ? ids : [0, 1];
    };
    for (let round = 0; round < 300; round++) {
      const a = Array.from({ length: 1 + Math.floor(rnd() * 8) }, sentence);
      const b = Array.from({ length: 1 + Math.floor(rnd() * 8) }, sentence);
      const pairs = reference(a, b, v);
      const union = a.length + b.length - pairs.length;
      const unmatched = (x: number[], y: number[]) => x.filter((w) => !y.includes(w));
      const countA = new Map<number, number>();
      const countB = new Map<number, number>();
      for (const [i, j] of pairs) {
        for (const w of unmatched(a[i]!, b[j]!)) countA.set(w, (countA.get(w) ?? 0) + 1);
        for (const w of unmatched(b[j]!, a[i]!)) countB.set(w, (countB.get(w) ?? 0) + 1);
      }
      const veto = [...countA.values(), ...countB.values()].some((n) => n > 1);
      const want = pairs.length === 0 || veto ? 0 : pairs.length / union;
      expect(compareSections(a, b, v), JSON.stringify([a, b])).toBe(want);
    }
  });

  test('duplicatePairs finds the same pairs as comparing all pairs', () => {
    const ctx = context({
      'AGENTS.md': ['always', TESTING_A + RELEASE],
      'CLAUDE.md': ['always', TESTING_B],
      'GEMINI.md': ['always', RELEASE],
    });
    const sections = sectionsOf(ctx);
    const brute: [number, number][] = [];
    for (const a of sections)
      for (const b of sections)
        if (
          a.id < b.id &&
          a.file !== b.file &&
          compareSections(a.sentences, b.sentences, a.vocab) >= SECTION_THRESHOLD
        )
          brute.push([a.id, b.id]);
    expect(duplicatePairs(sections)).toEqual(brute);
    expect(brute).toHaveLength(2);
  });
});
