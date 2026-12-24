import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { readFrontmatter } from '../src/frontmatter.js';
import {
  REGISTRY,
  applyEntry,
  entryMatches,
  globLiteral,
  globToRegExp,
  skillDir,
  type EntryLoad,
} from '../src/registry.js';

const entry = (id: string) => {
  const e = REGISTRY.find((x) => x.id === id);
  if (!e) throw new Error(`no registry entry ${id}`);
  return e;
};

/** Entry ids that match `path`. */
const matching = (path: string) => REGISTRY.filter((e) => entryMatches(e, path)).map((e) => e.id);

/** Apply entry `id` to `path` with the given file text (frontmatter) and sibling files. */
function load(id: string, path: string, text = '', files: string[] = [path]): EntryLoad | null {
  return applyEntry(entry(id), path, readFrontmatter(text), (p) => files.includes(p), text);
}

const fm = (body: string) => `---\n${body}\n---\n\nBody.\n`;

test('the registry has one entry per format from spec §3, with unique ids', () => {
  expect(REGISTRY.map((e) => e.id)).toEqual([
    'agents-md',
    'claude-md',
    'claude-rules',
    'claude-skills',
    'claude-commands',
    'claude-agents',
    'gemini-md',
    'copilot',
    'copilot-skills',
    'copilot-instructions',
    'cursor-legacy',
    'cursor-rules',
    'cursor-skills',
    'cursor-agents',
    'opencode-skills',
    'windsurf-legacy',
    'windsurf-rules',
  ]);
});

test('.cursorrules and Windsurf entries are provisional, the rest are not (CD-37)', () => {
  expect(REGISTRY.filter((e) => e.provisional).map((e) => e.id)).toEqual([
    'cursor-legacy',
    'windsurf-legacy',
    'windsurf-rules',
  ]);
});

test('every entry names its source doc in the data and in a code comment', () => {
  const source = readFileSync(
    fileURLToPath(new URL('../src/registry.ts', import.meta.url)),
    'utf8',
  );
  for (const e of REGISTRY) {
    expect(e.source, e.id).toMatch(/^https:\/\//);
    // The entry's own comment: from the `{` that opens it to its id, however long its quotes.
    const at = source.indexOf(`id: '${e.id}'`);
    const block = source.slice(source.lastIndexOf('  {\n', at), at);
    expect(block, e.id).toContain(`// ${e.source}`);
  }
});

describe('globs', () => {
  test('** spans directories, * stays inside one segment', () => {
    expect(globToRegExp('**/AGENTS.md').test('AGENTS.md')).toBe(true);
    expect(globToRegExp('**/AGENTS.md').test('a/b/AGENTS.md')).toBe(true);
    expect(globToRegExp('**/AGENTS.md').test('a/NOTAGENTS.md')).toBe(false);
    expect(globToRegExp('.windsurf/rules/*.md').test('.windsurf/rules/a.md')).toBe(true);
    expect(globToRegExp('.windsurf/rules/*.md').test('.windsurf/rules/x/a.md')).toBe(false);
    expect(globToRegExp('.cursor/rules/**/*.mdc').test('.cursor/rules/a.mdc')).toBe(true);
    expect(globToRegExp('.cursor/rules/**/*.mdc').test('.cursor/rules/x/y/a.mdc')).toBe(true);
  });

  test('each glob literal is a run every matching path contains (CD-44 prefilter)', () => {
    expect(globLiteral('**/AGENTS.md')).toBe('AGENTS.md');
    expect(globLiteral('**/.claude/skills/*/**')).toBe('.claude/skills/');
    expect(globLiteral('.claude/commands/**/*.md')).toBe('.claude/commands/');
    expect(globLiteral('.windsurf/rules/*.md')).toBe('.windsurf/rules/');
    expect(globLiteral('**/.claude/agents/**/*.md')).toBe('.claude/agents/');
    expect(globLiteral('**/.opencode/skills/*/**')).toBe('.opencode/skills/');
    expect(globLiteral('a?b')).toBe('a');
    expect(globLiteral('**')).toBe('');
  });

  test('entryMatches with the literal prefilter matches the plain regex on every glob', () => {
    const segments = [
      '',
      'a',
      '.claude',
      '.cursor',
      '.github',
      '.agents',
      '.windsurf',
      '.opencode',
      'agents',
      'skills',
      'rules',
      'commands',
      'instructions',
      'x',
    ];
    const names = [
      'AGENTS.md',
      'CLAUDE.md',
      'GEMINI.md',
      'SKILL.md',
      'a.md',
      'a.mdc',
      'copilot-instructions.md',
      'b.instructions.md',
      '.cursorrules',
      '.windsurfrules',
      'AGENTS.mdx',
      'CLAUDE.md.bak',
    ];
    const paths: string[] = [];
    for (const a of segments)
      for (const b of segments)
        for (const n of names) paths.push([a, b, n].filter((s) => s !== '').join('/'));
    paths.push(
      '.claude/skills/x/y/z.md',
      '.github/instructions/a/b.instructions.md',
      'a/.claude/CLAUDE.md',
      '.claude/agents/x/y/a.md',
      '.cursor/agents/x/a.md',
    );
    let matched = 0;
    for (const e of REGISTRY) {
      for (const path of paths) {
        const plain = e.paths.some((g) => globToRegExp(g).test(path));
        expect(entryMatches(e, path), `${e.id} ${path}`).toBe(plain);
        if (plain) matched++;
      }
    }
    expect(matched).toBeGreaterThan(100);
  });

  test('paths match the entries from the spec table', () => {
    expect(matching('AGENTS.md')).toEqual(['agents-md']);
    expect(matching('packages/api/AGENTS.md')).toEqual(['agents-md']);
    expect(matching('CLAUDE.md')).toEqual(['claude-md']);
    expect(matching('.claude/CLAUDE.md')).toEqual(['claude-md']);
    expect(matching('pkg/.claude/CLAUDE.md')).toEqual(['claude-md']);
    expect(matching('CLAUDE.local.md')).toEqual([]);
    expect(matching('.claude/rules/testing.md')).toEqual(['claude-rules']);
    expect(matching('.claude/rules/x/y.md')).toEqual(['claude-rules']);
    expect(matching('.claude/skills/release/SKILL.md')).toEqual(['claude-skills']);
    expect(matching('.claude/skills/release/scripts/run.sh')).toEqual(['claude-skills']);
    expect(matching('packages/api/.claude/skills/x/SKILL.md')).toEqual(['claude-skills']);
    expect(matching('.claude/skills/SKILL.md')).toEqual([]);
    expect(matching('apps/api/.claude/rules/x/y.md')).toEqual(['claude-rules']);
    expect(matching('.claude/commands/deploy.md')).toEqual(['claude-commands']);
    expect(matching('.claude/commands/frontend/component.md')).toEqual(['claude-commands']);
    expect(matching('packages/.claude/commands/deploy.md')).toEqual([]);
    expect(matching('.cursor/skills/test/SKILL.md')).toEqual(['cursor-skills']);
    expect(matching('apps/web/.agents/skills/ci/ref.md')).toEqual(['cursor-skills']);
    expect(matching('.agents/skills/SKILL.md')).toEqual([]);
    expect(matching('GEMINI.md')).toEqual(['gemini-md']);
    expect(matching('.github/copilot-instructions.md')).toEqual(['copilot']);
    expect(matching('.github/instructions/ts.instructions.md')).toEqual(['copilot-instructions']);
    expect(matching('.github/instructions/ts.md')).toEqual([]);
    expect(matching('.cursorrules')).toEqual(['cursor-legacy']);
    expect(matching('.cursor/rules/a.mdc')).toEqual(['cursor-rules']);
    expect(matching('.cursor/rules/a.md')).toEqual([]);
    expect(matching('.windsurfrules')).toEqual(['windsurf-legacy']);
    expect(matching('.windsurf/rules/a.md')).toEqual(['windsurf-rules']);
    expect(matching('README.md')).toEqual([]);
    expect(matching('docs/AGENTS.md.bak')).toEqual([]);
  });
});

describe('root or nested: AGENTS.md, CLAUDE.md, GEMINI.md', () => {
  test.each([
    ['agents-md', 'AGENTS.md', 'always'],
    ['agents-md', 'packages/api/AGENTS.md', 'conditional'],
    ['claude-md', 'CLAUDE.md', 'always'],
    ['claude-md', '.claude/CLAUDE.md', 'always'],
    ['claude-md', 'web/CLAUDE.md', 'conditional'],
    ['claude-md', 'web/.claude/CLAUDE.md', 'conditional'],
    ['gemini-md', 'GEMINI.md', 'always'],
    ['gemini-md', 'src/GEMINI.md', 'conditional'],
  ])('%s %s is %s', (id, path, expected) => {
    expect(load(id, path)).toEqual({ load: expected });
  });
});

describe('fixed: Copilot and the legacy single-file rules', () => {
  test.each(['copilot', 'cursor-legacy', 'windsurf-legacy'])('%s is always', (id) => {
    expect(load(id, 'x')).toEqual({ load: 'always' });
  });
});

describe('claude-rules: paths frontmatter', () => {
  test('no frontmatter, or no paths: always', () => {
    expect(load('claude-rules', '.claude/rules/a.md', '# Rule\n')).toEqual({ load: 'always' });
    expect(load('claude-rules', '.claude/rules/a.md', fm('description: x'))).toEqual({
      load: 'always',
    });
  });

  test('paths as a list or a string: conditional', () => {
    const r = '.claude/rules/a.md';
    expect(load('claude-rules', r, fm('paths:\n  - "src/**/*.ts"'))).toEqual({
      load: 'conditional',
    });
    expect(load('claude-rules', r, fm('paths: src/**/*.ts'))).toEqual({ load: 'conditional' });
  });

  test('an empty paths list is no paths', () => {
    expect(load('claude-rules', '.claude/rules/a.md', fm('paths: []'))).toEqual({ load: 'always' });
  });
});

describe('copilot-instructions: applyTo', () => {
  const p = '.github/instructions/a.instructions.md';
  test.each([
    ['applyTo: "**"', 'always'],
    ['applyTo: "**/*"', 'always'],
    ["applyTo: '**'", 'always'],
    ['applyTo: "**/*.ts,**/*.tsx"', 'conditional'],
    ['applyTo: "src/**, **"', 'always'],
    ['applyTo: "src/**"', 'conditional'],
    ['description: no applyTo', 'on-demand'],
  ])('%s is %s', (body, expected) => {
    expect(load('copilot-instructions', p, fm(body))).toEqual({ load: expected });
  });
});

describe('cursor-rules: alwaysApply, globs, description', () => {
  const p = '.cursor/rules/a.mdc';
  test.each([
    ['alwaysApply: true', 'always'],
    ['alwaysApply: true\nglobs: "*.ts"', 'always'],
    ['alwaysApply: false\nglobs: "**/*.ts"', 'conditional'],
    ['globs: src/**/*.ts, lib/**', 'conditional'],
    ['description: TypeScript style', 'on-demand'],
    ['description: x\nglobs:\nalwaysApply: false', 'on-demand'],
    ['alwaysApply: "true"', 'always'],
    ["alwaysApply: 'TRUE'", 'always'],
    ['alwaysApply: true\n  # always on', 'always'],
    ['alwaysApply: "false"\nglobs: "*.ts"', 'conditional'],
  ])('%s is %s', (body, expected) => {
    expect(load('cursor-rules', p, fm(body))).toEqual({ load: expected });
  });

  test('no frontmatter at all: on-demand', () => {
    expect(load('cursor-rules', p, 'Use tabs.\n')).toEqual({ load: 'on-demand' });
  });

  test.each([
    'alwaysApply: yes',
    'alwaysApply: 1\nglobs: "*.ts"',
    'description: x\nalwaysApply:',
    'alwaysApply: [true]',
    'alwaysApply:\n  value: false\nglobs: "*.ts"',
    'alwaysApply: "tru\n  e"',
    'alwaysApply: {a: b}',
    'alwaysApply: false\nalwaysApply: maybe',
  ])('an alwaysApply that is not a boolean (%j) is always, provisional', (body) => {
    expect(load('cursor-rules', p, fm(body))).toEqual({ load: 'always', provisional: true });
  });

  test.each([
    ['alwaysApply: "FALSE"\nglobs: "*.ts"', 'conditional'],
    ['alwaysApply: maybe\nalwaysApply: false', 'on-demand'],
    ['alwaysApply:\n  value: true\nalwaysApply: False', 'on-demand'],
  ])('a readable alwaysApply is not provisional: %j is %s', (body, expected) => {
    expect(load('cursor-rules', p, fm(body))).toEqual({ load: expected });
  });
});

describe('windsurf-rules: trigger', () => {
  const p = '.windsurf/rules/a.md';
  test.each([
    ['trigger: always_on', 'always'],
    ['trigger: glob\nglobs: "*.ts"', 'conditional'],
    ['trigger: model_decision', 'on-demand'],
    ['trigger: manual', 'on-demand'],
    // Not specified: counted as always so the cost is never understated.
    ['description: none', 'always'],
    ['trigger: something_new', 'always'],
  ])('%s is %s', (body, expected) => {
    expect(load('windsurf-rules', p, fm(body))).toEqual({ load: expected });
  });
});

describe('claude-skills', () => {
  const skill = '.claude/skills/release/SKILL.md';
  const body = fm('name: release\ndescription: Cut a release. Use when asked to publish.');

  test('skill folder of a path', () => {
    expect(skillDir(skill)).toBe('.claude/skills/release');
    expect(skillDir('a/b/.claude/skills/x/ref/y.md')).toBe('a/b/.claude/skills/x');
    expect(skillDir('.claude/skills/SKILL.md')).toBeNull();
    const cursor = ['.cursor/skills', '.agents/skills'];
    expect(skillDir('a/.agents/skills/x/SKILL.md', cursor)).toBe('a/.agents/skills/x');
    expect(skillDir('.cursor/skills/x/r/y.md', cursor)).toBe('.cursor/skills/x');
    expect(skillDir('.claude/skills/x/SKILL.md', cursor)).toBeNull();
  });

  test('a root skill: body on-demand, description always', () => {
    expect(load('claude-skills', skill, body)).toEqual({
      load: 'on-demand',
      descriptionLoad: 'always',
      description: 'Cut a release. Use when asked to publish.',
    });
  });

  test('a nested skill folder: description conditional', () => {
    const nested = 'packages/api/.claude/skills/deploy/SKILL.md';
    expect(load('claude-skills', nested, body)).toMatchObject({
      load: 'on-demand',
      descriptionLoad: 'conditional',
    });
  });

  test('disable-model-invocation: true: the description is never loaded', () => {
    const off = fm('description: Manual only.\ndisable-model-invocation: true');
    const hit = load('claude-skills', skill, off);
    expect(hit).toEqual({ load: 'on-demand', description: 'Manual only.' });
    expect(hit).not.toHaveProperty('descriptionLoad');
    const on = fm('description: x\ndisable-model-invocation: false');
    expect(load('claude-skills', skill, on)).toMatchObject({ descriptionLoad: 'always' });
  });

  test('other files in the folder are on-demand, with no description', () => {
    const ref = '.claude/skills/release/reference/checklist.md';
    expect(load('claude-skills', ref, '# Checklist\n', [skill, ref])).toEqual({
      load: 'on-demand',
    });
  });

  test('a folder without SKILL.md is not a skill', () => {
    const stray = '.claude/skills/notes/README.md';
    expect(load('claude-skills', stray, '# Notes\n', [stray])).toBeNull();
  });

  test('a skill without a description falls back to the first paragraph of the body', () => {
    const text =
      '---\nname: release\n---\n\n# Release\n\nCut a release.\nUse when asked.\n\nMore.\n';
    expect(load('claude-skills', skill, text)).toEqual({
      load: 'on-demand',
      descriptionLoad: 'always',
      description: 'Cut a release.\nUse when asked.',
    });
    expect(load('claude-skills', skill, '# Only a title\n')).toMatchObject({ description: '' });
    expect(load('claude-skills', skill, 'No frontmatter.\n\nx')).toMatchObject({
      description: 'No frontmatter.',
    });
  });

  test('quoted "true" counts as true for disable-model-invocation', () => {
    for (const v of ['"true"', "'TRUE'", '"True"']) {
      const hit = load(
        'claude-skills',
        skill,
        fm(`description: x\ndisable-model-invocation: ${v}`),
      );
      expect(hit).not.toHaveProperty('descriptionLoad');
    }
    const off = fm('description: x\ndisable-model-invocation: "false"');
    expect(load('claude-skills', skill, off)).toMatchObject({ descriptionLoad: 'always' });
  });
});
