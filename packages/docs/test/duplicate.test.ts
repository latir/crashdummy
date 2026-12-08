import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import type { CheckContext } from '../src/checks/context.js';
import {
  MIN_SECTION_WORDS,
  RULE,
  SECTION_THRESHOLD,
  duplicatePairs,
  duplicateSection,
  sectionSimilarity,
  sectionsOf,
} from '../src/checks/duplicate.js';
import { checks } from '../src/checks/index.js';
import { normalize, sentences, splitUnits, stem } from '../src/checks/sections.js';
import { run } from '../src/main.js';
import type { AgentFile, DocsReport, LoadType } from '../src/report.js';
import { estimateTokens } from '../src/tokens.js';
import { fixtureNames, materialize, readExpected } from './helpers/fixtures.js';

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

/** A check context over in-memory files: path → [load, text]. */
function context(files: Record<string, [LoadType, string]>): CheckContext {
  const agentFiles: AgentFile[] = Object.keys(files)
    .sort()
    .map((path) => ({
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
const RELEASE = `## Releases

Bump the version in package.json, update the changelog and tag the commit.
Publishing needs the owner's approval; never publish from a feature branch.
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

  test('duplicated: each copy points at the other; only the later always-loaded copy is dead', async () => {
    const { findings } = await report(materialize('duplicated'));
    expect(findings).toEqual([
      {
        rule: RULE,
        severity: 'warn',
        file: '.cursor/rules/testing.mdc',
        line: 6,
        message: 'The "Testing" section repeats CLAUDE.md:3.',
        related: { file: 'CLAUDE.md', line: 3 },
        deadTokens: 0,
      },
      expect.objectContaining({
        file: 'CLAUDE.md',
        line: 3,
        related: { file: '.cursor/rules/testing.mdc', line: 6 },
      }),
    ]);
    expect(findings[1]!.deadTokens).toBeGreaterThan(0);
  });

  test('duplicated: the dead copy counts its own lines (spec §8)', async () => {
    const dir = materialize('duplicated');
    const text = readFileSync(join(dir, 'CLAUDE.md'), 'utf8');
    const section = text.split('\n').slice(2, 7).join('\n') + '\n'; // lines 3–7
    const expected = Math.round((estimateTokens(text) * [...section].length) / [...text].length);
    const claude = (await report(dir)).findings.find((f) => f.file === 'CLAUDE.md')!;
    expect(claude.deadTokens).toBe(expected);
  });

  test('the check is registered', () => {
    expect(checks).toContain(duplicateSection);
  });
});

describe('splitUnits', () => {
  test('headings start sections; a heading alone is not a unit', () => {
    const units = splitUnits('# Title\n\n## Empty\n\n## A\n\nfirst\n\nsecond\n\n## B\ntext\n');
    expect(units.map((u) => [u.line, u.endLine, u.heading, u.prose])).toEqual([
      [5, 9, 'A', 'first\nsecond'],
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

describe('normalize and sentences', () => {
  test('markup and link destinations go, link and code-span text stays', () => {
    expect(normalize('**Run** `pnpm test` per [the guide](docs/x.md).')).toBe(
      '  run    pnpm test  per the guide.',
    );
    expect(normalize('[ref]: https://example.com')).toBe('');
    expect(normalize('Use <kbd>Ctrl</kbd>')).toBe('use  ctrl ');
  });

  test('sentences end at punctuation, blank lines and list items, not at line wraps', () => {
    expect(
      sentences('Run the tests\nbefore pushing. Then tag.\n- bump version\n- update notes'),
    ).toEqual([['befor', 'push', 'run', 'test'], ['tag'], ['bump', 'version'], ['not', 'updat']]);
  });

  test('stopwords are dropped and suffixes stemmed', () => {
    expect(
      ['tests', 'failing', 'committing', 'commit', 'applies', 'applied', 'class'].map(stem),
    ).toEqual(['test', 'fail', 'commit', 'commit', 'apply', 'apply', 'class']);
    expect(sentences('It is the one.')).toEqual([['one']]);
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

  test('the same input gives the same findings', () => {
    const files: Record<string, [LoadType, string]> = {
      'AGENTS.md': ['always', TESTING_A + RELEASE],
      'CLAUDE.md': ['always', RELEASE + TESTING_B],
    };
    const first = duplicateSection(context(files));
    expect(first).toHaveLength(4);
    expect(duplicateSection(context(files))).toEqual(first);
  });

  test('scales: 2,000 sections across 200 files with one planted pair, within 500 ms', () => {
    // Generated text over a 2,000-word vocabulary: every word recurs in many sections, so
    // posting lists are long and an all-pairs loop would be slow.
    const vocab = Array.from({ length: 2000 }, (_, i) => `word${i.toString(36)}x`);
    let seed = 7;
    const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    const sentence = () =>
      Array.from({ length: 8 }, () => vocab[Math.floor(rnd() * vocab.length)]).join(' ');
    const files: Record<string, [LoadType, string]> = {};
    for (let f = 0; f < 200; f++) {
      let text = '';
      for (let k = 0; k < 10; k++)
        text += `## S${k}\n\n${sentence()}. ${sentence()}. ${sentence()}.\n\n`;
      files[`rules/${String(f).padStart(3, '0')}.md`] = ['always', text];
    }
    files['rules/000.md']![1] += TESTING_A;
    files['rules/199.md']![1] += TESTING_B;
    const ctx = context(files);
    const start = performance.now();
    const findings = duplicateSection(ctx);
    const ms = performance.now() - start;
    expect(sectionsOf(ctx)).toHaveLength(2002);
    expect(findings.map((f) => f.file)).toEqual(['rules/000.md', 'rules/199.md']);
    expect(ms).toBeLessThan(500);
  });

  test('duplicatePairs finds the same pairs as comparing all pairs', () => {
    const ctx = context({
      'AGENTS.md': ['always', TESTING_A + RELEASE],
      'CLAUDE.md': ['always', TESTING_B],
      'GEMINI.md': ['always', RELEASE],
    });
    const sections = sectionsOf(ctx);
    const brute: [number, number][] = [];
    const words = (sec: (typeof sections)[number]) => sec.sentences.map((x) => x.map(String));
    for (const a of sections)
      for (const b of sections)
        if (
          a.id < b.id &&
          a.file !== b.file &&
          sectionSimilarity(words(a), words(b)) >= SECTION_THRESHOLD
        )
          brute.push([a.id, b.id]);
    expect(duplicatePairs(sections)).toEqual(brute);
    expect(brute).toHaveLength(2);
  });
});
