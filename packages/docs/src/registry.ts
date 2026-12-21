/**
 * The harness registry (spec §3): which paths are agent files and how each harness loads them.
 * It is data: adding a harness is adding an entry to `REGISTRY`, not changing discovery.
 */
import { firstParagraph, hasKey, type Frontmatter } from './frontmatter.js';
import type { LoadType } from './report.js';

/** One frontmatter test of a `frontmatter` load rule. The first case that holds wins. */
export interface FrontmatterCase {
  key: string;
  /**
   * `true`: the value is the boolean `true`.
   * `set`: a non-empty string or a non-empty list.
   * `oneOf`: the value, or any comma-separated part or list item of it, is one of these.
   */
  test: 'true' | 'set' | { oneOf: readonly string[] };
  load: LoadType;
  /**
   * With the `true` test: the load when the key is written but its value cannot be read as a
   * boolean (not `true`/`false`, quoted or not, or YAML outside the supported subset). The file
   * is then provisional: its cost is never understated (spec §3).
   */
  unreadable?: LoadType;
}

export type LoadRule =
  /** The same load for every matched file. */
  | { kind: 'fixed'; load: LoadType }
  /** `always` for the listed root paths, `conditional` (its subtree) anywhere else. */
  | { kind: 'root-or-nested'; root: readonly string[] }
  /** Decided by frontmatter cases, in order; `otherwise` when none holds. */
  | { kind: 'frontmatter'; cases: readonly FrontmatterCase[]; otherwise: LoadType }
  /**
   * A skill folder (`<dir>/.claude/skills/<name>/`, only when it holds a `SKILL.md`). Every file
   * in it is on-demand. `SKILL.md`'s description is loaded always at the root, conditional
   * below it, and never with `disable-model-invocation: true`.
   */
  | { kind: 'skill' };

export interface RegistryEntry {
  /** Stable id, reported in `AgentFile.harnesses`. */
  id: string;
  /**
   * The agent tool that reads these files (spec §7): one product can have several entries
   * (Claude Code reads CLAUDE.md, rules and skills). Copies of a section that one tool loads
   * always are paid for twice; copies read by different tools are not.
   */
  tool: string;
  /** Globs relative to the report root: `**` any depth, `*` within one path segment. */
  paths: readonly string[];
  load: LoadRule;
  /** Its files follow `@path` imports (spec §3). */
  imports?: true;
  /**
   * Its files' `mdc:` link destinations are repo paths from the report root (Cursor's
   * `[repo.md](mdc:ai/references/repo.md)`, spec §3), followed and checked like relative links.
   */
  mdcLinks?: true;
  /** Loading rule not yet verified against the harness's docs or real repos (spec §3, §14.1). */
  provisional?: true;
  /** The doc the loading rule comes from. */
  source: string;
}

export const REGISTRY: readonly RegistryEntry[] = [
  {
    // https://agents.md/ (nearest AGENTS.md applies to its subtree)
    id: 'agents-md',
    tool: 'agents-md',
    paths: ['**/AGENTS.md'],
    load: { kind: 'root-or-nested', root: ['AGENTS.md'] },
    source: 'https://agents.md/',
  },
  {
    // https://code.claude.com/docs/en/memory (project memory, nested CLAUDE.md, @imports)
    id: 'claude-md',
    tool: 'claude-code',
    paths: ['**/CLAUDE.md', '**/.claude/CLAUDE.md'],
    load: { kind: 'root-or-nested', root: ['CLAUDE.md', '.claude/CLAUDE.md'] },
    imports: true,
    source: 'https://code.claude.com/docs/en/memory',
  },
  {
    // https://code.claude.com/docs/en/memory (".claude/rules/", path-specific rules)
    id: 'claude-rules',
    tool: 'claude-code',
    paths: ['.claude/rules/**/*.md'],
    load: {
      kind: 'frontmatter',
      cases: [{ key: 'paths', test: 'set', load: 'conditional' }],
      otherwise: 'always',
    },
    source: 'https://code.claude.com/docs/en/memory',
  },
  {
    // https://code.claude.com/docs/en/skills (description in context, body loaded on use)
    id: 'claude-skills',
    tool: 'claude-code',
    paths: ['**/.claude/skills/*/**'],
    load: { kind: 'skill' },
    source: 'https://code.claude.com/docs/en/skills',
  },
  {
    // https://github.com/google-gemini/gemini-cli/blob/main/docs/cli/gemini-md.md
    // Nested files: the docs disagree on when they load (spec §14.3); treated as conditional.
    id: 'gemini-md',
    tool: 'gemini-cli',
    paths: ['**/GEMINI.md'],
    load: { kind: 'root-or-nested', root: ['GEMINI.md'] },
    imports: true,
    source: 'https://github.com/google-gemini/gemini-cli/blob/main/docs/cli/gemini-md.md',
  },
  {
    // https://docs.github.com/en/copilot/how-tos/configure-custom-instructions/add-repository-instructions
    id: 'copilot',
    tool: 'copilot',
    paths: ['.github/copilot-instructions.md'],
    load: { kind: 'fixed', load: 'always' },
    source:
      'https://docs.github.com/en/copilot/how-tos/configure-custom-instructions/add-repository-instructions',
  },
  {
    // https://docs.github.com/en/copilot/how-tos/configure-custom-instructions/add-repository-instructions
    // ("path-specific custom instructions"). Without `applyTo` a file is not applied
    // automatically, only when attached by hand: on-demand.
    id: 'copilot-instructions',
    tool: 'copilot',
    paths: ['.github/instructions/**/*.instructions.md'],
    load: {
      kind: 'frontmatter',
      cases: [
        { key: 'applyTo', test: { oneOf: ['**', '**/*'] }, load: 'always' },
        { key: 'applyTo', test: 'set', load: 'conditional' },
      ],
      otherwise: 'on-demand',
    },
    source:
      'https://docs.github.com/en/copilot/how-tos/configure-custom-instructions/add-repository-instructions',
  },
  {
    // https://docs.grok.com/build/agents-window/rules (cursor.com/docs/context/rules redirects
    // there). Unverified: the page does not mention .cursorrules at all, see spec §14.1.
    id: 'cursor-legacy',
    tool: 'cursor',
    paths: ['.cursorrules'],
    load: { kind: 'fixed', load: 'always' },
    // `mdc:` links as in cursor-rules (CD-37).
    mdcLinks: true,
    provisional: true,
    source: 'https://docs.grok.com/build/agents-window/rules',
  },
  {
    // https://docs.grok.com/build/agents-window/rules (cursor.com/docs/context/rules redirects
    // there; read 2026-12-18). Its table: alwaysApply true "Always included"; globs "Auto-attached
    // when a matching file is in context"; description only "Agent reads the description and
    // pulls the rule in when relevant"; none "Included only when you @-mention the rule".
    id: 'cursor-rules',
    tool: 'cursor',
    paths: ['.cursor/rules/**/*.mdc'],
    load: {
      kind: 'frontmatter',
      cases: [
        { key: 'alwaysApply', test: 'true', load: 'always', unreadable: 'always' },
        { key: 'globs', test: 'set', load: 'conditional' },
      ],
      otherwise: 'on-demand',
    },
    // `[repo.md](mdc:ai/references/repo.md)`: a repo path from the root (CD-37). The page does
    // not name `mdc:`, but says of file references: "Agent reads the file with its tools when it
    // needs the content. The file's contents are not inlined into the prompt". So a target is
    // on-demand, as every linked file.
    mdcLinks: true,
    source: 'https://docs.grok.com/build/agents-window/rules',
  },
  {
    // https://docs.windsurf.com/windsurf/cascade/memories (legacy .windsurfrules); unverified,
    // see spec §14.1
    id: 'windsurf-legacy',
    tool: 'windsurf',
    paths: ['.windsurfrules'],
    load: { kind: 'fixed', load: 'always' },
    provisional: true,
    source: 'https://docs.windsurf.com/windsurf/cascade/memories',
  },
  {
    // https://docs.windsurf.com/windsurf/cascade/memories (rule activation modes); unverified,
    // see spec §14.1. No or an unknown `trigger` is not specified: counted as always, so the
    // cost is never understated (spec §4).
    id: 'windsurf-rules',
    tool: 'windsurf',
    paths: ['.windsurf/rules/*.md'],
    load: {
      kind: 'frontmatter',
      cases: [
        { key: 'trigger', test: { oneOf: ['always_on'] }, load: 'always' },
        { key: 'trigger', test: { oneOf: ['glob'] }, load: 'conditional' },
        { key: 'trigger', test: { oneOf: ['model_decision', 'manual'] }, load: 'on-demand' },
      ],
      otherwise: 'always',
    },
    provisional: true,
    source: 'https://docs.windsurf.com/windsurf/cascade/memories',
  },
];

/**
 * The agent tools that read a file, from its harness ids (spec §7). An id that is not a
 * registry entry stands for itself.
 */
export function toolsOf(harnesses: readonly string[]): string[] {
  const tools = harnesses.map((id) => REGISTRY.find((e) => e.id === id)?.tool ?? id);
  return [...new Set(tools)].sort();
}

/** A glob as a regex over a root-relative path: `**` spans segments, `*` stays inside one. */
export function globToRegExp(glob: string): RegExp {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const ch = glob[i]!;
    if (glob.startsWith('**/', i)) {
      re += '(?:.*/)?';
      i += 2;
    } else if (glob.startsWith('**', i)) {
      re += '.*';
      i += 1;
    } else if (ch === '*') re += '[^/]*';
    else if (ch === '?') re += '[^/]';
    else re += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`);
}

const compiled = new Map<string, RegExp>();
function matcher(glob: string): RegExp {
  let re = compiled.get(glob);
  if (!re) compiled.set(glob, (re = globToRegExp(glob)));
  return re;
}

export function entryMatches(entry: RegistryEntry, path: string): boolean {
  return entry.paths.some((glob) => matcher(glob).test(path));
}

/** Whether a file's `mdc:` links are repo paths: a registry entry that reads them matches it. */
export function readsMdcLinks(path: string): boolean {
  return REGISTRY.some((e) => e.mdcLinks === true && entryMatches(e, path));
}

/** A boolean `true`, or a quoted `"true"` in any case: never understate a load (spec §4). */
export function isTrue(value: Frontmatter[string] | undefined): boolean {
  return value === true || (typeof value === 'string' && value.trim().toLowerCase() === 'true');
}

/** A boolean, or a quoted `true`/`false` in any case. */
function isBoolean(value: Frontmatter[string] | undefined): boolean {
  return (
    typeof value === 'boolean' ||
    (typeof value === 'string' && /^(true|false)$/i.test(value.trim()))
  );
}

function caseHolds(test: FrontmatterCase['test'], value: Frontmatter[string] | undefined): boolean {
  if (value === undefined) return false;
  if (test === 'true') return isTrue(value);
  const parts = (Array.isArray(value) ? value : typeof value === 'string' ? value.split(',') : [])
    .map((p) => p.trim())
    .filter((p) => p !== '');
  if (test === 'set') return parts.length > 0;
  return parts.some((p) => test.oneOf.includes(p));
}

/** What an entry says about one matched file. */
export interface EntryLoad {
  load: LoadType;
  /** Skills only: the description's load; absent when it is never loaded. */
  descriptionLoad?: 'always' | 'conditional';
  /** Skills only: the description text. */
  description?: string;
  /** The load rests on frontmatter that could not be read: report the file as provisional. */
  provisional?: true;
}

/** The skill folder a path belongs to (`<dir>/.claude/skills/<name>`), or null. */
export function skillDir(path: string): string | null {
  const m = /^((?:.*\/)?\.claude\/skills\/[^/]+)\//.exec(path);
  return m ? m[1]! : null;
}

/**
 * Whether an entry claims a file it matches, from paths alone, so it is decided before the file
 * is read: a skill entry claims only files in a `.claude/skills/<name>/` folder with a `SKILL.md`.
 */
export function entryClaims(
  entry: RegistryEntry,
  path: string,
  isFile: (path: string) => boolean,
): boolean {
  if (entry.load.kind !== 'skill') return true;
  const dir = skillDir(path);
  return dir !== null && isFile(`${dir}/SKILL.md`);
}

/**
 * Apply an entry's load rule to a file it matches. Returns null when the entry does not claim
 * the file after all (a file in a `.claude/skills/<name>/` folder without a `SKILL.md`).
 * `isFile` tells whether a root-relative path is a discovered file. `text` is the file's text,
 * for a skill without a `description` (its first paragraph stands in, as in Claude Code).
 */
export function applyEntry(
  entry: RegistryEntry,
  path: string,
  frontmatter: Frontmatter,
  isFile: (path: string) => boolean,
  text = '',
): EntryLoad | null {
  const rule = entry.load;
  switch (rule.kind) {
    case 'fixed':
      return { load: rule.load };
    case 'root-or-nested':
      return { load: rule.root.includes(path) ? 'always' : 'conditional' };
    case 'frontmatter': {
      for (const c of rule.cases) {
        const value = frontmatter[c.key];
        if (caseHolds(c.test, value)) return { load: c.load };
        if (c.unreadable && hasKey(frontmatter, c.key) && !isBoolean(value)) {
          return { load: c.unreadable, provisional: true };
        }
      }
      return { load: rule.otherwise };
    }
    case 'skill': {
      if (!entryClaims(entry, path, isFile)) return null;
      const dir = skillDir(path)!;
      if (path !== `${dir}/SKILL.md`) return { load: 'on-demand' };
      const own = frontmatter.description;
      const description = typeof own === 'string' && own !== '' ? own : firstParagraph(text);
      if (isTrue(frontmatter['disable-model-invocation'])) {
        return { load: 'on-demand', description };
      }
      const atRoot = dir.startsWith('.claude/skills/');
      return { load: 'on-demand', descriptionLoad: atRoot ? 'always' : 'conditional', description };
    }
  }
}
