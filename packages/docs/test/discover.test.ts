import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { discover, runGit, walk, type DiscoverOptions } from '../src/discover.js';
import { buildReport } from '../src/report.js';
import { estimateTokens } from '../src/tokens.js';

const made: string[] = [];
afterAll(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A temp directory holding `files` (path to content). */
function tree(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'crashdummy-docs-discover-'));
  made.push(dir);
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
  return dir;
}

const noGit: DiscoverOptions = { git: () => null };

/** path -> load, for compact assertions. */
function loads(dir: string, options: DiscoverOptions = noGit): Record<string, string> {
  return Object.fromEntries(discover(dir, options).map((f) => [f.path, f.load]));
}

const fm = (body: string, text = 'Body.') => `---\n${body}\n---\n\n${text}\n`;

const hasGit = spawnSync('git', ['--version']).status === 0;

describe('registry matching', () => {
  test('one file per format, with its load', () => {
    const dir = tree({
      'AGENTS.md': '# a',
      'web/AGENTS.md': '# a',
      'CLAUDE.md': '# c',
      'web/CLAUDE.md': '# c',
      '.claude/rules/always.md': '# r',
      '.claude/rules/ts.md': fm('paths:\n  - "**/*.ts"'),
      'GEMINI.md': '# g',
      'lib/GEMINI.md': '# g',
      '.github/copilot-instructions.md': '# c',
      '.github/instructions/all.instructions.md': fm('applyTo: "**"'),
      '.github/instructions/ts.instructions.md': fm('applyTo: "**/*.ts"'),
      '.cursorrules': 'x',
      '.cursor/rules/a.mdc': fm('alwaysApply: true'),
      '.cursor/rules/g.mdc': fm('globs: "*.ts"'),
      '.cursor/rules/d.mdc': fm('description: only when asked'),
      '.windsurfrules': 'x',
      '.windsurf/rules/on.md': fm('trigger: always_on'),
      '.windsurf/rules/glob.md': fm('trigger: glob'),
      '.windsurf/rules/manual.md': fm('trigger: manual'),
      'CLAUDE.local.md': '# personal',
      'README.md': '# readme',
      'src/index.ts': 'export {}',
    });
    expect(loads(dir)).toEqual({
      '.claude/rules/always.md': 'always',
      '.claude/rules/ts.md': 'conditional',
      '.cursor/rules/a.mdc': 'always',
      '.cursor/rules/d.mdc': 'on-demand',
      '.cursor/rules/g.mdc': 'conditional',
      '.cursorrules': 'always',
      '.github/copilot-instructions.md': 'always',
      '.github/instructions/all.instructions.md': 'always',
      '.github/instructions/ts.instructions.md': 'conditional',
      '.windsurf/rules/glob.md': 'conditional',
      '.windsurf/rules/manual.md': 'on-demand',
      '.windsurf/rules/on.md': 'always',
      '.windsurfrules': 'always',
      'AGENTS.md': 'always',
      'CLAUDE.md': 'always',
      'GEMINI.md': 'always',
      'lib/GEMINI.md': 'conditional',
      'web/AGENTS.md': 'conditional',
      'web/CLAUDE.md': 'conditional',
    });
  });

  test('provisional entries mark their files', () => {
    const dir = tree({ 'AGENTS.md': '# a', '.cursorrules': 'x', '.windsurf/rules/a.md': 'x' });
    const byPath = Object.fromEntries(discover(dir, noGit).map((f) => [f.path, f]));
    expect(byPath['.cursorrules']?.provisional).toBe(true);
    expect(byPath['.windsurf/rules/a.md']?.provisional).toBe(true);
    expect(byPath['AGENTS.md']).not.toHaveProperty('provisional');
  });

  test('a cursor rule whose alwaysApply cannot be read is always and provisional', () => {
    const dir = tree({
      '.cursor/rules/odd.mdc': fm('alwaysApply: yes\nglobs: "*.ts"'),
      '.cursor/rules/map.mdc': fm('alwaysApply:\n  on: true'),
      '.cursor/rules/off.mdc': fm('alwaysApply: false\nglobs: "*.ts"'),
    });
    const byPath = Object.fromEntries(discover(dir, noGit).map((f) => [f.path, f]));
    expect(byPath['.cursor/rules/odd.mdc']).toMatchObject({ load: 'always', provisional: true });
    expect(byPath['.cursor/rules/map.mdc']).toMatchObject({ load: 'always', provisional: true });
    expect(byPath['.cursor/rules/off.mdc']).toMatchObject({ load: 'conditional' });
  });

  test('bytes on disk and tokens from the one estimate', () => {
    const text = '# Ünïcode ✓\n\nfour';
    const [file] = discover(tree({ 'AGENTS.md': text }), noGit);
    expect(file).toEqual({
      path: 'AGENTS.md',
      harnesses: ['agents-md'],
      load: 'always',
      bytes: Buffer.byteLength(text),
      tokens: estimateTokens(text),
    });
    expect(estimateTokens(text)).toBe(Math.ceil([...text].length / 4));
    expect(estimateTokens('')).toBe(0);
  });
});

describe('skills', () => {
  const skill = fm(
    'name: s\ndescription: Do the thing. Use when asked.',
    '# Skill\n\nSee [ref](ref.md).',
  );

  test('root skill: every file on-demand, description always', () => {
    const dir = tree({
      '.claude/skills/s/SKILL.md': skill,
      '.claude/skills/s/ref.md': '# ref',
      '.claude/skills/s/scripts/run.sh': 'echo hi',
    });
    const files = discover(dir, noGit);
    expect(files.map((f) => [f.path, f.load])).toEqual([
      ['.claude/skills/s/SKILL.md', 'on-demand'],
      ['.claude/skills/s/ref.md', 'on-demand'],
      ['.claude/skills/s/scripts/run.sh', 'on-demand'],
    ]);
    expect(files[0]).toMatchObject({
      harnesses: ['claude-skills'],
      descriptionLoad: 'always',
      descriptionTokens: estimateTokens('Do the thing. Use when asked.'),
    });
    expect(files[1]).not.toHaveProperty('descriptionTokens');
  });

  test('nested skill folder: description conditional', () => {
    const dir = tree({ 'packages/api/.claude/skills/s/SKILL.md': skill });
    expect(discover(dir, noGit)[0]).toMatchObject({
      load: 'on-demand',
      descriptionLoad: 'conditional',
    });
  });

  test('disable-model-invocation: description never loaded, tokens still reported', () => {
    const dir = tree({
      '.claude/skills/s/SKILL.md': fm('description: Manual.\ndisable-model-invocation: true'),
    });
    const [file] = discover(dir, noGit);
    expect(file).not.toHaveProperty('descriptionLoad');
    expect(file?.descriptionTokens).toBe(estimateTokens('Manual.'));
    expect(buildReport('.', discover(dir, noGit)).totals).toEqual({
      alwaysLoadedTokens: 0,
      conditionalTokens: 0,
      onDemandTokens: file!.tokens,
      deadTokens: 0,
    });
  });

  test('a folder under .claude/skills without SKILL.md is not a skill', () => {
    expect(loads(tree({ '.claude/skills/notes/README.md': '# x' }))).toEqual({});
  });
});

describe('formats missed on the CD-41 dogfood repos', () => {
  // Chia-Network/cadt keeps its skills in `.cursor/skills/`, PackmindHub/packmind in
  // `.agents/skills/` and `.cursor/skills/`. Cursor reads both, at any depth (its skills page).
  test('Cursor skill folders: .cursor/skills and .agents/skills, root and nested', () => {
    const dir = tree({
      '.cursor/skills/test/SKILL.md': fm('name: test\ndescription: Run the tests.'),
      '.cursor/skills/test/ref.md': '# ref',
      '.agents/skills/ci/SKILL.md': fm('name: ci\ndescription: Debug CI.'),
      'apps/web/.cursor/skills/deploy/SKILL.md': fm('name: deploy\ndescription: Deploy web.'),
      '.cursor/skills/manual/SKILL.md': fm('description: x\ndisable-model-invocation: true'),
      '.cursor/skills/notes/README.md': '# not a skill',
    });
    const files = discover(dir, noGit);
    expect(files.map((f) => [f.path, f.load, f.descriptionLoad ?? null, f.harnesses])).toEqual([
      ['.agents/skills/ci/SKILL.md', 'on-demand', 'always', ['cursor-skills']],
      ['.cursor/skills/manual/SKILL.md', 'on-demand', null, ['cursor-skills']],
      ['.cursor/skills/test/SKILL.md', 'on-demand', 'always', ['cursor-skills']],
      ['.cursor/skills/test/ref.md', 'on-demand', null, ['cursor-skills']],
      ['apps/web/.cursor/skills/deploy/SKILL.md', 'on-demand', 'conditional', ['cursor-skills']],
    ]);
  });

  test('a skill named build is found in .agents/skills', () => {
    const dir = tree({ '.agents/skills/build/SKILL.md': fm('description: Build it.') });
    expect(loads(dir)).toEqual({ '.agents/skills/build/SKILL.md': 'on-demand' });
  });

  // PackmindHub/packmind keeps path rules in `apps/api/.claude/rules/`. Claude Code's memory
  // page: "A subdirectory's .claude/rules/ files load on demand, like that subdirectory's
  // CLAUDE.md."
  test('a .claude/rules directory below the root is conditional, like a nested CLAUDE.md', () => {
    const dir = tree({
      '.claude/rules/a.md': '# always',
      'apps/api/.claude/rules/packmind/b.md': '# nested',
      'apps/api/.claude/rules/c.md': fm('paths: "src/**"'),
    });
    expect(loads(dir)).toEqual({
      '.claude/rules/a.md': 'always',
      'apps/api/.claude/rules/c.md': 'conditional',
      'apps/api/.claude/rules/packmind/b.md': 'conditional',
    });
  });

  // livestorejs/livestore keeps `.claude/commands/update-deps.md`. Claude Code's skills page:
  // "Custom commands have been merged into skills ... Claude can invoke them".
  test('a .claude/commands file is a skill: body on-demand, description always', () => {
    const dir = tree({
      '.claude/commands/update-deps.md': fm('description: Update the deps.', '# Update'),
      '.claude/commands/frontend/component.md': '# Component\n\nMake a component.\n',
      '.claude/commands/manual.md': fm('description: x\ndisable-model-invocation: true'),
      // Nested command folders are not documented: not discovered.
      'packages/.claude/commands/nested.md': fm('description: Nested.'),
    });
    const files = discover(dir, noGit);
    expect(files.map((f) => [f.path, f.load, f.descriptionLoad ?? null, f.harnesses])).toEqual([
      ['.claude/commands/frontend/component.md', 'on-demand', 'always', ['claude-commands']],
      ['.claude/commands/manual.md', 'on-demand', null, ['claude-commands']],
      ['.claude/commands/update-deps.md', 'on-demand', 'always', ['claude-commands']],
    ]);
    expect(files[0]!.descriptionTokens).toBe(estimateTokens('Make a component.'));
    expect(files[2]!.descriptionTokens).toBe(estimateTokens('Update the deps.'));
  });
});

/** path, load, description load and harnesses, for compact assertions. */
const described = (dir: string) =>
  discover(dir, noGit).map((f) => [f.path, f.load, f.descriptionLoad ?? null, f.harnesses]);

describe('agent definitions and skill folders (CD-53)', () => {
  // PackmindHub/packmind and triggerdotdev/trigger.dev keep `.claude/agents/`. Claude Code's
  // sub-agents page: descriptions "take up context"; the system prompt "only loads when that
  // subagent runs"; "every .claude/agents/ between there and the repository root is scanned",
  // "recursively".
  test('Claude agents: body on-demand, description always at the root, conditional below', () => {
    const dir = tree({
      '.claude/agents/reviewer.md': fm('name: reviewer\ndescription: Reviews code.', '# Review'),
      '.claude/agents/review/deep.md': fm('name: deep\ndescription: Deep review.'),
      'apps/web/.claude/agents/web.md': fm('name: web\ndescription: Web work.'),
    });
    const files = discover(dir, noGit);
    expect(files.map((f) => [f.path, f.load, f.descriptionLoad ?? null, f.harnesses])).toEqual([
      ['.claude/agents/review/deep.md', 'on-demand', 'always', ['claude-agents']],
      ['.claude/agents/reviewer.md', 'on-demand', 'always', ['claude-agents']],
      ['apps/web/.claude/agents/web.md', 'on-demand', 'conditional', ['claude-agents']],
    ]);
    expect(files[1]!.descriptionTokens).toBe(estimateTokens('Reviews code.'));
  });

  // "No name: Claude Code treats the file as documentation kept beside your agents"; "A name
  // that starts with -, contains :, or is longer than 256 characters" and "A name but no
  // description": skipped.
  test('a Claude agent file without a usable name or a description is not an agent', () => {
    const dir = tree({
      '.claude/agents/README.md': '# Our agents\n\nSee each file.\n',
      '.claude/agents/no-description.md': fm('name: lonely'),
      '.claude/agents/empty-description.md': fm('name: empty\ndescription: ""'),
      '.claude/agents/dash.md': fm('name: -x\ndescription: d'),
      '.claude/agents/colon.md': fm('name: a:b\ndescription: d'),
      '.claude/agents/long.md': fm(`name: ${'n'.repeat(257)}\ndescription: d`),
      '.claude/agents/ok.md': fm(`name: "${'n'.repeat(256)}"\ndescription: 'Quoted.'`),
    });
    expect(described(dir)).toEqual([
      ['.claude/agents/ok.md', 'on-demand', 'always', ['claude-agents']],
    ]);
  });

  test('a file linked from a Claude agent is on demand; non-markdown files are not agents', () => {
    const dir = tree({
      '.claude/agents/a.md': fm('name: a\ndescription: d', 'See [guide](../../docs/guide.md).'),
      '.claude/agents/notes.txt': 'name: x',
      'docs/guide.md': '# Guide',
    });
    expect(described(dir)).toEqual([
      ['.claude/agents/a.md', 'on-demand', 'always', ['claude-agents']],
      ['docs/guide.md', 'on-demand', null, ['claude-agents']],
    ]);
  });

  // Chia-Network/cadt keeps `.cursor/agents/test-runner.md`. Cursor's subagents page: project
  // subagents in `.cursor/agents/`; `description` "Short description shown in Task tool hints.
  // Agent reads this to decide delegation"; `name` optional.
  test('Cursor agents: root .cursor/agents only; description always when set', () => {
    const dir = tree({
      '.cursor/agents/test-runner.md': fm('name: test-runner\ndescription: Runs tests.'),
      '.cursor/agents/plain.md': '# Plain\n\nNo frontmatter.\n',
      // Not documented: subfolders and nested project folders.
      '.cursor/agents/sub/deep.md': fm('description: Deep.'),
      'apps/web/.cursor/agents/web.md': fm('description: Web.'),
    });
    expect(described(dir)).toEqual([
      ['.cursor/agents/plain.md', 'on-demand', null, ['cursor-agents']],
      ['.cursor/agents/test-runner.md', 'on-demand', 'always', ['cursor-agents']],
    ]);
  });

  // PackmindHub/packmind keeps `.github/skills/`. GitHub's agent skills page: "Project skills,
  // stored in your repository (.github/skills, ...)"; Copilot decides "based on your prompt and
  // the skill's description".
  test('Copilot skills: root .github/skills, description always; nested folders are not read', () => {
    const dir = tree({
      '.github/skills/ci/SKILL.md': fm('name: ci\ndescription: Debug CI.'),
      '.github/skills/ci/references/logs.md': '# Logs',
      '.github/skills/notes/README.md': '# not a skill',
      'packages/.github/skills/ci/SKILL.md': fm('name: ci\ndescription: Nested.'),
    });
    expect(described(dir)).toEqual([
      ['.github/skills/ci/SKILL.md', 'on-demand', 'always', ['copilot-skills']],
      ['.github/skills/ci/references/logs.md', 'on-demand', null, ['copilot-skills']],
    ]);
  });

  // PackmindHub/packmind keeps `.opencode/skills/`. OpenCode's skills page: it lists "skills
  // that have a description"; "skills without one are not advertised"; project sources are
  // searched "from the current directory to the filesystem root".
  test('OpenCode skills: description always at the root, conditional below, none without one', () => {
    const dir = tree({
      '.opencode/skills/release/SKILL.md': fm('name: release\ndescription: Cut a release.'),
      '.opencode/skills/build/SKILL.md': fm('description: Build it.'),
      '.opencode/skills/bare/SKILL.md': '# Bare\n\nNo description: not advertised.\n',
      '.opencode/skills/manual/SKILL.md': fm('description: x\ndisable-model-invocation: true'),
      'packages/.opencode/skills/api/SKILL.md': fm('description: API work.'),
    });
    const files = discover(dir, noGit);
    expect(files.map((f) => [f.path, f.load, f.descriptionLoad ?? null, f.harnesses])).toEqual([
      ['.opencode/skills/bare/SKILL.md', 'on-demand', null, ['opencode-skills']],
      ['.opencode/skills/build/SKILL.md', 'on-demand', 'always', ['opencode-skills']],
      ['.opencode/skills/manual/SKILL.md', 'on-demand', null, ['opencode-skills']],
      ['.opencode/skills/release/SKILL.md', 'on-demand', 'always', ['opencode-skills']],
      ['packages/.opencode/skills/api/SKILL.md', 'on-demand', 'conditional', ['opencode-skills']],
    ]);
    expect(files[0]!.descriptionTokens).toBeUndefined();
  });

  // GitHub's "Creating and adding a skill" (github/docs data/reusables/copilot/
  // creating-adding-skills.md): "**description** (required): A description of what the skill
  // does, and when Copilot should use it." No first-paragraph fallback, unlike Claude Code.
  test('Copilot skills: a SKILL.md without a description advertises nothing', () => {
    const dir = tree({
      '.github/skills/bare/SKILL.md': '# Bare\n\nNo description here.\n',
      '.github/skills/blank/SKILL.md': fm('name: blank\ndescription: "   "'),
    });
    const files = discover(dir, noGit);
    expect(files.map((f) => [f.path, f.load, f.descriptionLoad ?? null])).toEqual([
      ['.github/skills/bare/SKILL.md', 'on-demand', null],
      ['.github/skills/blank/SKILL.md', 'on-demand', null],
    ]);
    expect(files.every((f) => f.descriptionTokens === undefined)).toBe(true);
  });

  // OpenCode's skills page: "Each source can contain either form" (`skills/review.md` and
  // `skills/git-release/SKILL.md`); "Markdown files must be at the source root"; "Files named
  // exactly `SKILL.md` can be nested in grouping directories, such as ...
  // `skills/teams/release/SKILL.md`"; "A directory containing `SKILL.md` is one skill";
  // "Search stops six directories below the source root".
  test('OpenCode skills: flat Markdown files at the source root and SKILL.md in grouping folders', () => {
    const dir = tree({
      '.opencode/skills/review.md': fm('description: Review a change.'),
      '.opencode/skills/notes.txt': 'not markdown',
      '.opencode/skills/teams/release/SKILL.md': fm('description: Cut a release.'),
      '.opencode/skills/teams/release/references/policy.md': '# Policy',
      // Inside a skill: not searched for more skills.
      '.opencode/skills/teams/release/inner/SKILL.md': fm('description: Inner.'),
      '.opencode/skills/teams/loose.md': fm('description: Not at the source root.'),
      '.opencode/skills/a/b/c/d/e/f/SKILL.md': fm('description: Six deep.'),
      '.opencode/skills/z/b/c/d/e/f/g/SKILL.md': fm('description: Seven deep.'),
      'packages/.opencode/skills/lint.md': fm('description: Lint.'),
    });
    expect(described(dir)).toEqual([
      ['.opencode/skills/a/b/c/d/e/f/SKILL.md', 'on-demand', 'always', ['opencode-skills']],
      ['.opencode/skills/review.md', 'on-demand', 'always', ['opencode-skills']],
      ['.opencode/skills/teams/release/SKILL.md', 'on-demand', 'always', ['opencode-skills']],
      ['.opencode/skills/teams/release/inner/SKILL.md', 'on-demand', null, ['opencode-skills']],
      [
        '.opencode/skills/teams/release/references/policy.md',
        'on-demand',
        null,
        ['opencode-skills'],
      ],
      ['packages/.opencode/skills/lint.md', 'on-demand', 'conditional', ['opencode-skills']],
    ]);
  });

  // OpenCode's skills page: "Hidden files and directories and `node_modules` are skipped."
  test('OpenCode skills: hidden files and folders below .opencode/skills are skipped', () => {
    const dir = tree({
      '.opencode/skills/.draft/SKILL.md': fm('description: Draft.'),
      '.opencode/skills/.wip.md': fm('description: Hidden flat file.'),
      '.opencode/skills/.group/ship/SKILL.md': fm('description: Hidden group.'),
      '.opencode/skills/ok/SKILL.md': fm('description: Shown.'),
    });
    expect(described(dir)).toEqual([
      ['.opencode/skills/ok/SKILL.md', 'on-demand', 'always', ['opencode-skills']],
    ]);
  });

  // anomalyco/opencode@8d3fd1b packages/core/src/config/plugin/skill-scan.ts L18 drops entries in
  // `FSUtil.ignoredDirectories`, packages/util/src/fs-util.ts L259:
  // `["node_modules", ".git", ".venv", "venv", "__pycache__"]`.
  test('OpenCode skills: venv and __pycache__ folders are skipped (FSUtil.ignoredDirectories)', () => {
    const dir = tree({
      '.opencode/skills/venv/SKILL.md': fm('description: In venv.'),
      '.opencode/skills/group/__pycache__/x/SKILL.md': fm('description: In pycache.'),
      '.opencode/skills/__pycache__/y/SKILL.md': fm('description: In pycache.'),
      '.opencode/skills/venvy/SKILL.md': fm('description: Shown.'),
    });
    expect(described(dir)).toEqual([
      ['.opencode/skills/venvy/SKILL.md', 'on-demand', 'always', ['opencode-skills']],
    ]);
  });

  // OpenCode's skills page: "A directory containing `SKILL.md` is one skill. OpenCode does not
  // search inside it for more skills." skill-scan.ts L29-33 (anomalyco/opencode@8d3fd1b) applies
  // this at depth 0 too: a `SKILL.md` in the source root ends the scan before flat files.
  test('OpenCode skills: a SKILL.md at the source root makes the source one skill', () => {
    const dir = tree({
      '.opencode/skills/SKILL.md': fm('description: The whole source.'),
      '.opencode/skills/review.md': fm('description: Review a change.'),
      '.opencode/skills/inner/SKILL.md': fm('description: Inner.'),
      '.opencode/skills/references/policy.txt': 'policy',
    });
    expect(described(dir)).toEqual([
      ['.opencode/skills/SKILL.md', 'on-demand', 'always', ['opencode-skills']],
      ['.opencode/skills/inner/SKILL.md', 'on-demand', null, ['opencode-skills']],
      ['.opencode/skills/references/policy.txt', 'on-demand', null, ['opencode-skills']],
      ['.opencode/skills/review.md', 'on-demand', null, ['opencode-skills']],
    ]);
  });

  // OpenCode's skills page, "IDs": `<source>/git-release.md` and `<source>/teams/release/SKILL.md`
  // derive IDs from the path (skill-file.ts L44-47). skill-scan.ts L45 returns `files.toSorted()`
  // and skill.ts L238-239 does `skills.set(skill.id, skill)` in that order, so within a source
  // the file whose path sorts last keeps the ID (anomalyco/opencode@8d3fd1b).
  test('OpenCode skills: an ID defined twice in one source keeps only the last in path order', () => {
    const dir = tree({
      '.opencode/skills/release.md': fm('description: Flat release.'),
      '.opencode/skills/teams/release/SKILL.md': fm('description: Team release.'),
      '.opencode/skills/zeta.md': fm('description: Flat zeta.'),
      '.opencode/skills/a/zeta/SKILL.md': fm('description: Nested zeta.'),
      '.opencode/skills/a/ship/SKILL.md': fm('description: Ship A.'),
      '.opencode/skills/b/ship/SKILL.md': fm('description: Ship B.'),
      // Another source: its own scan, so no collision within it.
      'packages/.opencode/skills/release.md': fm('description: Package release.'),
    });
    expect(described(dir)).toEqual([
      ['.opencode/skills/a/ship/SKILL.md', 'on-demand', null, ['opencode-skills']],
      ['.opencode/skills/a/zeta/SKILL.md', 'on-demand', null, ['opencode-skills']],
      ['.opencode/skills/b/ship/SKILL.md', 'on-demand', 'always', ['opencode-skills']],
      ['.opencode/skills/release.md', 'on-demand', null, ['opencode-skills']],
      ['.opencode/skills/teams/release/SKILL.md', 'on-demand', 'always', ['opencode-skills']],
      ['.opencode/skills/zeta.md', 'on-demand', 'always', ['opencode-skills']],
      ['packages/.opencode/skills/release.md', 'on-demand', 'conditional', ['opencode-skills']],
    ]);
  });

  // Left out: no doc the registry cites says these load (spec §3).
  test('nested .cursor/rules, .gitlab/duo/skills, .cursor/commands and nested commands stay undiscovered', () => {
    const dir = tree({
      'apps/web/.cursor/rules/a.mdc': fm('alwaysApply: true'),
      '.gitlab/duo/skills/ci/SKILL.md': fm('name: ci\ndescription: d'),
      '.cursor/commands/ship.md': '# Ship',
      'packages/.claude/commands/x.md': fm('description: d'),
    });
    expect(described(dir)).toEqual([]);
  });
});

describe('most expensive load wins across harnesses', () => {
  test('a nested AGENTS.md inside a skill folder is conditional, both harnesses listed', () => {
    const dir = tree({
      '.claude/skills/s/SKILL.md': fm('description: x'),
      '.claude/skills/s/AGENTS.md': '# a',
    });
    const file = discover(dir, noGit).find((f) => f.path === '.claude/skills/s/AGENTS.md');
    expect(file).toMatchObject({ load: 'conditional', harnesses: ['agents-md', 'claude-skills'] });
  });

  test('a link never lowers a load, but adds the linking harness', () => {
    const dir = tree({ 'AGENTS.md': 'See [claude](CLAUDE.md).', 'CLAUDE.md': '# c' });
    const file = discover(dir, noGit).find((f) => f.path === 'CLAUDE.md');
    expect(file).toMatchObject({ load: 'always', harnesses: ['agents-md', 'claude-md'] });
  });

  test('an import raises a nested file to the importer load', () => {
    const dir = tree({ 'CLAUDE.md': '@web/CLAUDE.md', 'web/CLAUDE.md': '# nested' });
    expect(loads(dir)['web/CLAUDE.md']).toBe('always');
  });
});

describe('@path imports', () => {
  test('imported files take the importer load and harness', () => {
    const dir = tree({
      'CLAUDE.md': 'Read @docs/style.md and @GUIDE first.',
      'docs/style.md': '# style',
      GUIDE: 'guide',
      'web/CLAUDE.md': 'See @notes.md.',
      'web/notes.md': '# notes',
      'GEMINI.md': '@docs/gemini.md',
      'docs/gemini.md': '# g',
    });
    const files = discover(dir, noGit);
    expect(Object.fromEntries(files.map((f) => [f.path, [f.load, f.harnesses.join()]]))).toEqual({
      'CLAUDE.md': ['always', 'claude-md'],
      GUIDE: ['always', 'claude-md'],
      'GEMINI.md': ['always', 'gemini-md'],
      'docs/gemini.md': ['always', 'gemini-md'],
      'docs/style.md': ['always', 'claude-md'],
      'web/CLAUDE.md': ['conditional', 'claude-md'],
      'web/notes.md': ['conditional', 'claude-md'],
    });
  });

  test('followed 4 levels deep, not 5', () => {
    const dir = tree({
      'CLAUDE.md': '@l1.md',
      'l1.md': '@l2.md',
      'l2.md': '@l3.md',
      'l3.md': '@l4.md',
      'l4.md': '@l5.md',
      'l5.md': '# too deep',
    });
    expect(Object.keys(loads(dir))).toEqual(['CLAUDE.md', 'l1.md', 'l2.md', 'l3.md', 'l4.md']);
  });

  test('imports without a markdown extension continue the chain; binary files do not', () => {
    const dir = tree({
      'CLAUDE.md': '@GUIDE @data.bin',
      GUIDE: 'See @docs/style.txt',
      'docs/style.txt': '@deep.md',
      'docs/deep.md': '# deep',
      'data.bin': '\u0000\u0001 @hidden.md',
      'hidden.md': '# hidden',
    });
    expect(loads(dir)).toEqual({
      'CLAUDE.md': 'always',
      GUIDE: 'always',
      'data.bin': 'always',
      'docs/deep.md': 'always',
      'docs/style.txt': 'always',
    });
  });

  test.each(['B', 'D'])(
    'loads do not depend on path order or on loads raised mid-pass (nested dir %s)',
    (n) => {
      const dir = tree({
        'CLAUDE.md': '@i1.md',
        'i1.md': '@i2.md',
        'i2.md': '@i3.md',
        'i3.md': `@${n}/CLAUDE.md`,
        [`${n}/CLAUDE.md`]: '@x.md',
        [`${n}/x.md`]: '# x',
      });
      // x.md is 5 imports from the root CLAUDE.md, 1 from the nested seed (conditional).
      expect(loads(dir)).toEqual({
        'CLAUDE.md': 'always',
        'i1.md': 'always',
        'i2.md': 'always',
        'i3.md': 'always',
        [`${n}/CLAUDE.md`]: 'always',
        [`${n}/x.md`]: 'conditional',
      });
    },
  );

  test('depth counts from each seed; reached files take every reaching seed', () => {
    const dir = tree({
      'CLAUDE.md': '@a.md',
      'a.md': '@b.md',
      'b.md': '@c.md',
      'c.md': '@d.md',
      'd.md': '@e.md',
      'e.md': '# five deep',
      'GEMINI.md': '@c.md',
    });
    const files = Object.fromEntries(
      discover(dir, noGit).map((f) => [f.path, [f.load, f.harnesses.join()]]),
    );
    expect(files).toEqual({
      'CLAUDE.md': ['always', 'claude-md'],
      'GEMINI.md': ['always', 'gemini-md'],
      'a.md': ['always', 'claude-md'],
      'b.md': ['always', 'claude-md'],
      'c.md': ['always', 'claude-md,gemini-md'],
      'd.md': ['always', 'claude-md,gemini-md'],
      // 5 from CLAUDE.md, 3 from GEMINI.md: reached by GEMINI.md only.
      'e.md': ['always', 'gemini-md'],
    });
  });

  test('cycles end', () => {
    const dir = tree({ 'CLAUDE.md': '@a.md', 'a.md': '@b.md', 'b.md': '@a.md @CLAUDE.md' });
    expect(Object.keys(loads(dir))).toEqual(['CLAUDE.md', 'a.md', 'b.md']);
  });

  test('ignored inside code spans and fences, in e-mails, and for missing files', () => {
    const dir = tree({
      'CLAUDE.md': ['`@span.md`', '```', '@fence.md', '```', 'me@mail.md', '@missing.md'].join(
        '\n',
      ),
      'span.md': 'x',
      'fence.md': 'x',
      'mail.md': 'x',
    });
    expect(Object.keys(loads(dir))).toEqual(['CLAUDE.md']);
  });

  test('not followed out of the root, from home paths, or from files without imports', () => {
    const outer = tree({ 'outside.md': '# outside', 'root/inner.md': '# inner' });
    const root = join(outer, 'root');
    writeFileSync(
      join(root, 'CLAUDE.md'),
      `@../outside.md @~/x.md @${join(outer, 'outside.md')} @${join(root, 'inner.md')}`,
    );
    writeFileSync(join(root, 'AGENTS.md'), '@agents-only.md');
    writeFileSync(join(root, 'agents-only.md'), 'x');
    expect(loads(root)).toEqual({
      'AGENTS.md': 'always',
      'CLAUDE.md': 'always',
      'inner.md': 'always',
    });
  });
});

describe('relative markdown links', () => {
  test('on-demand, one level only', () => {
    const dir = tree({
      'AGENTS.md': 'See [arch](docs/arch.md) and [site](https://x.dev/a.md).',
      'docs/arch.md': 'Then [deeper](deeper.md).',
      'docs/deeper.md': '# deeper',
    });
    expect(loads(dir)).toEqual({ 'AGENTS.md': 'always', 'docs/arch.md': 'on-demand' });
  });

  test('reference-style links and spaced or parenthesized destinations are followed', () => {
    const dir = tree({
      'AGENTS.md': [
        '[Architecture][arch], [Guide](<docs/team guide.md>), [v2](docs/guide(v2).md)',
        '> ```',
        '> [hidden](docs/hidden.md)',
        '> ```',
        '',
        '[arch]: docs/architecture.md',
      ].join('\n'),
      'docs/architecture.md': '# a',
      'docs/team guide.md': '# t',
      'docs/guide(v2).md': '# v2',
      'docs/hidden.md': '# h',
    });
    expect(loads(dir)).toEqual({
      'AGENTS.md': 'always',
      'docs/architecture.md': 'on-demand',
      'docs/guide(v2).md': 'on-demand',
      'docs/team guide.md': 'on-demand',
    });
  });

  test('not followed out of the root, into code, or to missing files', () => {
    const outer = tree({ 'outside.md': '# outside', 'root/x.md': 'x' });
    const root = join(outer, 'root');
    writeFileSync(
      join(root, 'AGENTS.md'),
      '[out](../outside.md) [in-out](sub/../../outside.md) `[c](x.md)` [gone](nope.md)',
    );
    expect(loads(root)).toEqual({ 'AGENTS.md': 'always' });
  });

  test('link targets inherit provisional from the linking file', () => {
    const dir = tree({
      '.windsurfrules': 'See [x](docs/x.md).',
      '.cursor/rules/a.mdc': fm('alwaysApply: true', 'See [y](../../docs/y.md).'),
      'docs/x.md': '# x',
      'docs/y.md': '# y',
    });
    const files = discover(dir, noGit);
    expect(files.find((f) => f.path === 'docs/x.md')).toMatchObject({
      load: 'on-demand',
      harnesses: ['windsurf-legacy'],
      provisional: true,
    });
    // `.cursor/rules` is verified (CD-37): its link targets are not provisional.
    const y = files.find((f) => f.path === 'docs/y.md')!;
    expect(y).toMatchObject({ load: 'on-demand', harnesses: ['cursor-rules'] });
    expect(y).not.toHaveProperty('provisional');
  });

  test('a link target takes the harnesses its linking file had before links', () => {
    const dir = tree({
      'AGENTS.md': '[c](CLAUDE.md)',
      'CLAUDE.md': '[n](notes.md)',
      'notes.md': '# n',
    });
    const files = discover(dir, noGit);
    expect(files.find((f) => f.path === 'CLAUDE.md')?.harnesses).toEqual([
      'agents-md',
      'claude-md',
    ]);
    expect(files.find((f) => f.path === 'notes.md')?.harnesses).toEqual(['claude-md']);
  });

  test('links from imported files are followed', () => {
    const dir = tree({ 'CLAUDE.md': '@a.md', 'a.md': '[b](b.md)', 'b.md': '# b' });
    expect(loads(dir)).toEqual({ 'CLAUDE.md': 'always', 'a.md': 'always', 'b.md': 'on-demand' });
  });
});

describe('Cursor mdc: links (CD-37)', () => {
  test('a cursor rule links .md files from the root: on-demand, with its harness', () => {
    const dir = tree({
      '.cursor/rules/repo.mdc': fm(
        'alwaysApply: true',
        'See [repo.md](mdc:ai/references/repo.md).',
      ),
      'ai/references/repo.md': 'Layout. [deeper](mdc:ai/deeper.md)',
      'ai/deeper.md': '# not followed: one level, and only rule files read mdc:',
    });
    const files = discover(dir, noGit);
    expect(files.map((f) => [f.path, f.load])).toEqual([
      ['.cursor/rules/repo.mdc', 'always'],
      ['ai/references/repo.md', 'on-demand'],
    ]);
    expect(files[1]).toMatchObject({ harnesses: ['cursor-rules'] });
    expect(files[1]).not.toHaveProperty('provisional');
  });

  // Copilot round 1 on PR #44: spreading every target into `push` overflowed the call stack.
  test('a rule with 200,000 mdc: links does not overflow the stack', () => {
    const dir = tree({
      '.cursor/rules/big.mdc': fm('alwaysApply: true', '[r](mdc:docs/r.md) '.repeat(200_000)),
      'docs/r.md': 'Linked.',
    });
    expect(discover(dir, noGit).map((f) => f.path)).toEqual(['.cursor/rules/big.mdc', 'docs/r.md']);
  });

  test('read from the root, never from the rule directory', () => {
    const dir = tree({
      '.cursor/rules/a.mdc': fm('alwaysApply: true', '[x](mdc:x.md)'),
      '.cursor/rules/x.md': '# next to the rule, not at the root',
    });
    expect(loads(dir)).toEqual({ '.cursor/rules/a.mdc': 'always' });
  });

  test('.cursorrules reads mdc: links too; code files and missing targets are not agent files', () => {
    const dir = tree({
      '.cursorrules': '[a](mdc:docs/a.md) [code](mdc:src/x.ts) [gone](mdc:docs/gone.md)',
      'docs/a.md': '# a',
      'src/x.ts': 'export {};',
    });
    expect(loads(dir)).toEqual({ '.cursorrules': 'always', 'docs/a.md': 'on-demand' });
  });

  test('other agent files do not read mdc: links: the scheme is a URL there', () => {
    const dir = tree({
      'AGENTS.md': '[a](mdc:docs/a.md)',
      'CLAUDE.md': '[a](mdc:docs/a.md)',
      'docs/a.md': '# a',
    });
    expect(loads(dir)).toEqual({ 'AGENTS.md': 'always', 'CLAUDE.md': 'always' });
  });
});

describe('skip list', () => {
  const files = {
    'AGENTS.md': [
      '[nm](node_modules/pkg/README.md)',
      '[fx](test/fixtures/README.md)',
      '[ok](docs/ok.md)',
    ].join('\n'),
    'docs/ok.md': '# ok',
    'node_modules/pkg/AGENTS.md': 'x',
    'node_modules/pkg/README.md': 'x',
    'dist/CLAUDE.md': 'x',
    'build/CLAUDE.md': 'x',
    'coverage/CLAUDE.md': 'x',
    '.git/CLAUDE.md': 'x',
    'test/fixtures/AGENTS.md': 'x',
    'test/fixtures/README.md': 'x',
    'pkg/fixtures/deep/CLAUDE.md': 'x',
    'pkg/AGENTS.md.fixture': 'x',
    'pkg/CLAUDE.md': 'x',
  };

  test('built-in directories and .fixture files are never entered or matched', () => {
    expect(loads(tree(files))).toEqual({
      'AGENTS.md': 'always',
      'docs/ok.md': 'on-demand',
      'pkg/CLAUDE.md': 'conditional',
    });
  });

  test('the walk asks git once, from the root, for ignored paths', () => {
    const dir = tree(files);
    const calls: [readonly string[], string][] = [];
    walk(dir, {
      git: (args, cwd) => {
        calls.push([args, cwd]);
        return null;
      },
    });
    expect(calls).toEqual([
      [['ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--directory'], dir],
    ]);
  });

  test('an injected git runner: ignored files and directories are skipped', () => {
    const dir = tree({ 'AGENTS.md': '[n](notes.md)', 'notes.md': 'x', 'secret/CLAUDE.md': 'x' });
    const git = () => 'notes.md\0secret/\0';
    expect(loads(dir, { git })).toEqual({ 'AGENTS.md': 'always' });
    expect(loads(dir)).toEqual({
      'AGENTS.md': 'always',
      'notes.md': 'on-demand',
      'secret/CLAUDE.md': 'conditional',
    });
  });

  describe.skipIf(!hasGit)('with the real git binary', () => {
    function repo() {
      const outer = tree({
        '.gitignore': 'sub/secret/\nnotes.md\n',
        'sub/AGENTS.md': '[n](notes.md)',
        'sub/notes.md': '# notes',
        'sub/secret/CLAUDE.md': '# secret',
      });
      const r = spawnSync('git', ['init', '-q'], { cwd: outer });
      expect(r.status).toBe(0);
      return join(outer, 'sub');
    }

    test('ignored paths are skipped, paths relative to a root below the repo top', () => {
      expect(loads(repo(), {})).toEqual({ 'AGENTS.md': 'always' });
    });

    test('without git (injected), only the built-in list applies', () => {
      expect(loads(repo(), noGit)).toEqual({
        'AGENTS.md': 'always',
        'notes.md': 'on-demand',
        'secret/CLAUDE.md': 'conditional',
      });
    });

    test('without git on PATH, only the built-in list applies', () => {
      const root = repo();
      const saved = process.env.PATH;
      process.env.PATH = '';
      try {
        expect(runGit(['--version'], root)).toBeNull();
        expect(loads(root, {})).toEqual({
          'AGENTS.md': 'always',
          'notes.md': 'on-demand',
          'secret/CLAUDE.md': 'conditional',
        });
      } finally {
        process.env.PATH = saved;
      }
    });

    test('outside a repository git fails and nothing extra is skipped', () => {
      const dir = tree({ 'AGENTS.md': '# a' });
      expect(loads(dir, {})).toEqual({ 'AGENTS.md': 'always' });
    });
  });
});

describe('symlinks (spec §3)', () => {
  const skill = (description: string) => fm(`description: ${description}`);

  test('symlinked files are read; symlinked directories inside the root are followed', () => {
    const dir = tree({ 'AGENTS.md': '# shared', 'real/CLAUDE.md': '# c' });
    symlinkSync(join(dir, 'AGENTS.md'), join(dir, 'CLAUDE.md'));
    symlinkSync(join(dir, 'real'), join(dir, 'linked'));
    symlinkSync(join(dir, 'missing.md'), join(dir, 'GEMINI.md'));
    expect(loads(dir)).toEqual({
      'AGENTS.md': 'always',
      'CLAUDE.md': 'always',
      'linked/CLAUDE.md': 'conditional',
      'real/CLAUDE.md': 'conditional',
    });
  });

  test('a symlinked .claude/skills counts its descriptions as always loaded', () => {
    const dir = tree({ 'CLAUDE.md': '# c', 'skills/lint/SKILL.md': skill('Lint the repo.') });
    mkdirSync(join(dir, '.claude'));
    symlinkSync('../skills', join(dir, '.claude/skills'));
    mkdirSync(join(dir, '.agents'));
    symlinkSync('../skills', join(dir, '.agents/skills'));
    const files = discover(dir, noGit);
    // `.agents/skills` is Cursor's skill folder (CD-41): one real file, two paths (aliases).
    expect(files.map((f) => [f.path, f.load, f.descriptionLoad])).toEqual([
      ['.agents/skills/lint/SKILL.md', 'on-demand', 'always'],
      ['.claude/skills/lint/SKILL.md', 'on-demand', 'always'],
      ['CLAUDE.md', 'always', undefined],
    ]);
    expect(walk(dir, noGit)).toEqual([
      '.agents/skills/lint/SKILL.md',
      '.claude/skills/lint/SKILL.md',
      'CLAUDE.md',
      'skills/lint/SKILL.md',
    ]);
  });

  test('links from a linked skill resolve from its real path; its own files keep the link path', () => {
    const dir = tree({
      'docs/guide.md': '# g',
      'skills/lint/ref.md': '# r',
      'skills/lint/SKILL.md': skill('Lint.') + '[r](ref.md) [g](../../docs/guide.md)\n',
    });
    mkdirSync(join(dir, '.claude'));
    symlinkSync('../skills', join(dir, '.claude/skills'));
    expect(loads(dir)).toEqual({
      '.claude/skills/lint/SKILL.md': 'on-demand',
      '.claude/skills/lint/ref.md': 'on-demand',
      'docs/guide.md': 'on-demand',
    });
  });

  // Copilot round 1 on PR #43: the path next to the link must not stand in for a real-path
  // resolution that leaves the root.
  test('a link that leaves the root from the real path is not followed lexically', () => {
    const dir = tree({
      'notes.md': '# n',
      'skills/lint/SKILL.md': fm('description: Lint.', '[n](../../../notes.md)'),
    });
    mkdirSync(join(dir, '.claude'));
    symlinkSync('../skills', join(dir, '.claude/skills'));
    expect(loads(dir)).toEqual({ '.claude/skills/lint/SKILL.md': 'on-demand' });
  });

  test('imports from a file behind a symlinked directory resolve from its real path', () => {
    // `.claude/CLAUDE.md` is always loaded; by its real path it is a nested, conditional
    // CLAUDE.md. Resolved from `.claude/`, `../../docs/a.md` would leave the root.
    const dir = tree({ 'config/claude/CLAUDE.md': '@../../docs/a.md\n', 'docs/a.md': '# a' });
    symlinkSync('config/claude', join(dir, '.claude'));
    expect(loads(dir)).toEqual({
      '.claude/CLAUDE.md': 'always',
      'config/claude/CLAUDE.md': 'conditional',
      'docs/a.md': 'always',
    });
  });

  test('a symlinked directory that points outside the root is not followed', () => {
    const outer = tree({ 'shared/x/SKILL.md': skill('Outside.'), 'root/AGENTS.md': '# a' });
    const root = join(outer, 'root');
    mkdirSync(join(root, '.claude'));
    symlinkSync('../../shared', join(root, '.claude/skills'));
    expect(walk(root, noGit)).toEqual(['AGENTS.md']);
  });

  test('loops are not followed, and the walk ends', () => {
    const dir = tree({ 'a/AGENTS.md': '# a', 'b/CLAUDE.md': '# b' });
    symlinkSync('..', join(dir, 'a/up'));
    symlinkSync('.', join(dir, 'a/self'));
    symlinkSync('../b', join(dir, 'a/to-b'));
    symlinkSync('../a', join(dir, 'b/to-a'));
    symlinkSync('.', join(dir, 'root'));
    expect(walk(dir, noGit)).toEqual([
      'a/AGENTS.md',
      'a/to-b/CLAUDE.md',
      'b/CLAUDE.md',
      'b/to-a/AGENTS.md',
    ]);
  });

  test('links into .git or node_modules, or named like a skipped directory, are not followed', () => {
    const dir = tree({
      'node_modules/pkg/AGENTS.md': '# n',
      '.git/info/AGENTS.md': '# g',
      'lib/AGENTS.md': '# l',
    });
    symlinkSync('node_modules/pkg', join(dir, 'pkg'));
    symlinkSync('.git/info', join(dir, 'info'));
    symlinkSync('lib', join(dir, 'dist'));
    symlinkSync('lib', join(dir, 'lib-link'));
    expect(walk(dir, noGit)).toEqual(['lib/AGENTS.md', 'lib-link/AGENTS.md']);
  });

  test('git ignores by real path: an ignored link (listed without a slash) or target is skipped', () => {
    const dir = tree({ 'skills/a/SKILL.md': skill('A.'), 'local/b/SKILL.md': skill('B.') });
    mkdirSync(join(dir, '.claude'));
    mkdirSync(join(dir, 'pkg/.claude'), { recursive: true });
    symlinkSync('../skills', join(dir, '.claude/skills'));
    symlinkSync('../../local', join(dir, 'pkg/.claude/skills'));
    mkdirSync(join(dir, 'x/.claude'), { recursive: true });
    symlinkSync('../../skills', join(dir, 'x/.claude/skills'));
    // git lists a symlink as a file entry: `x/.claude/skills`, never `x/.claude/skills/`.
    const git = () => 'local/\0x/.claude/skills\0skills/a/notes.md\0';
    expect(walk(dir, { git })).toEqual(['.claude/skills/a/SKILL.md', 'skills/a/SKILL.md']);
  });
});

test('symlinks whose real path is outside the root are never read', () => {
  const outer = tree({ 'secret.md': '# secret', 'dir/CLAUDE.md': '# c', 'root/AGENTS.md': '# a' });
  const root = join(outer, 'root');
  writeFileSync(join(root, 'GEMINI.md'), '@notes.md [s](secret-link.md)');
  symlinkSync(join(outer, 'secret.md'), join(root, 'CLAUDE.md'));
  symlinkSync(join(outer, 'secret.md'), join(root, 'notes.md'));
  symlinkSync(join(outer, 'secret.md'), join(root, 'secret-link.md'));
  symlinkSync(join(outer, 'dir'), join(root, 'linked'));
  expect(walk(root, noGit)).toEqual(['AGENTS.md', 'GEMINI.md']);
  expect(loads(root)).toEqual({ 'AGENTS.md': 'always', 'GEMINI.md': 'always' });
});

test('the skip list does not apply inside harness config directories', () => {
  const dir = tree({
    '.claude/skills/build/SKILL.md': fm('description: Build it.'),
    '.claude/skills/build/dist/notes.md': '# n',
    'pkg/.claude/skills/coverage/SKILL.md': fm('description: Cover it.'),
    '.cursor/rules/fixtures/a.mdc': fm('alwaysApply: true'),
    '.github/instructions/dist/a.instructions.md': fm('applyTo: "**/*.ts"'),
    '.windsurf/rules/build.md': fm('trigger: always_on'),
    '.claude/skills/build/node_modules/x/SKILL.md': '# never',
    '.claude/skills/build/.git/HEAD.md': '# never',
    'build/CLAUDE.md': '# skipped',
  });
  expect(loads(dir)).toEqual({
    '.claude/skills/build/SKILL.md': 'on-demand',
    '.claude/skills/build/dist/notes.md': 'on-demand',
    '.cursor/rules/fixtures/a.mdc': 'always',
    '.github/instructions/dist/a.instructions.md': 'conditional',
    '.windsurf/rules/build.md': 'always',
    'pkg/.claude/skills/coverage/SKILL.md': 'on-demand',
  });
});

test('totals: each file by load, skill descriptions by descriptionLoad', () => {
  const dir = tree({
    'AGENTS.md': 'a'.repeat(40),
    'web/AGENTS.md': 'b'.repeat(20),
    '.claude/skills/s/SKILL.md': fm('description: twelve chars'),
    'pkg/.claude/skills/t/SKILL.md': fm('description: eight ch'),
  });
  const files = discover(dir, noGit);
  const skills = files.filter((f) => f.path.endsWith('SKILL.md'));
  const report = buildReport('.', files);
  expect(report.totals).toEqual({
    alwaysLoadedTokens: 10 + estimateTokens('twelve chars'),
    conditionalTokens: 5 + estimateTokens('eight ch'),
    // Skill bodies only: their descriptions are counted above.
    onDemandTokens:
      skills[0]!.tokens -
      estimateTokens('twelve chars') +
      skills[1]!.tokens -
      estimateTokens('eight ch'),
    deadTokens: 0,
  });
  // Always-loaded text and no findings: everything is live (spec §8).
  expect(report.score).toBe(100);
  expect(report.findings).toEqual([]);
});

test('totals: a skill imported by CLAUDE.md counts once, as a whole always-loaded file', () => {
  const dir = tree({
    'CLAUDE.md': '@.claude/skills/s/SKILL.md',
    '.claude/skills/s/SKILL.md': fm('description: twelve chars', 'b'.repeat(40)),
  });
  const files = discover(dir, noGit);
  const skill = files.find((f) => f.path === '.claude/skills/s/SKILL.md')!;
  expect(skill).toMatchObject({ load: 'always', descriptionLoad: 'always' });
  expect(buildReport('.', files).totals).toEqual({
    alwaysLoadedTokens: files.find((f) => f.path === 'CLAUDE.md')!.tokens + skill.tokens,
    conditionalTokens: 0,
    onDemandTokens: 0,
    deadTokens: 0,
  });
});
