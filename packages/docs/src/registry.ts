/**
 * The harness registry (spec §3): which paths are agent files and how each harness loads them.
 * It is data: adding a harness is adding an entry to `REGISTRY`, not changing discovery.
 */
import { firstParagraph, hasKey, usableDescription, type Frontmatter } from './frontmatter.js';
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
  /**
   * Decided by frontmatter cases, in order; `otherwise` when none holds. With `nested`, a file
   * whose path does not start with `nested.root` (a copy of the directory below the report
   * root) takes `nested.load` instead.
   */
  | {
      kind: 'frontmatter';
      cases: readonly FrontmatterCase[];
      otherwise: LoadType;
      nested?: { root: string; load: LoadType };
    }
  /**
   * A skill folder (`<dir>/<root>/<name>/` for one of `roots`, only when it holds a
   * `SKILL.md`). Every file in it is on-demand. `SKILL.md`'s description is loaded always at
   * the report root, conditional below it, and never with `disable-model-invocation: true`.
   */
  | {
      kind: 'skill';
      roots: readonly string[];
      /**
       * Only a `description` is loaded: without one, nothing is (OpenCode). Otherwise the body's
       * first paragraph stands in, as in Claude Code.
       */
      requireDescription?: true;
      /**
       * OpenCode's layout: a Markdown file directly in a root is a skill by itself, and a
       * `SKILL.md` may sit in grouping folders up to `MAX_SKILL_DEPTH` levels below the root (the
       * outermost folder holding one is the skill; one in the root itself makes the root one
       * skill). Hidden entries and `node_modules`, `venv` and `__pycache__` below the root are
       * skipped, and of two skills in one root with the same path-derived ID only the one whose
       * path sorts last keeps its description load. Otherwise a skill is a `<root>/<name>/` folder.
       */
      grouped?: true;
    }
  /**
   * A one-file skill (a Claude Code command): the file is on-demand, its description (or first
   * paragraph) is loaded always, and never with `disable-model-invocation: true`.
   */
  | { kind: 'command' }
  /**
   * A subagent definition (CD-53): the file (its system prompt) is on-demand, its `description`
   * is loaded always under `root` at the report root, conditional in a copy of `root` below it,
   * and not at all without one. With `requireName` a file without a usable `name` or without a
   * `description` is not an agent definition (Claude Code skips it).
   */
  | { kind: 'agent'; root: string; requireName?: true };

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
    // "A subdirectory's .claude/rules/ files load on demand, like that subdirectory's CLAUDE.md"
    // (CD-41): conditional below the root.
    id: 'claude-rules',
    tool: 'claude-code',
    paths: ['**/.claude/rules/**/*.md'],
    load: {
      kind: 'frontmatter',
      cases: [{ key: 'paths', test: 'set', load: 'conditional' }],
      otherwise: 'always',
      nested: { root: '.claude/rules/', load: 'conditional' },
    },
    source: 'https://code.claude.com/docs/en/memory',
  },
  {
    // https://code.claude.com/docs/en/skills (description in context, body loaded on use)
    id: 'claude-skills',
    tool: 'claude-code',
    paths: ['**/.claude/skills/*/**'],
    load: { kind: 'skill', roots: ['.claude/skills'] },
    source: 'https://code.claude.com/docs/en/skills',
  },
  {
    // https://code.claude.com/docs/en/skills ("Custom commands have been merged into skills.
    // Your existing .claude/commands/ files keep working. Claude can invoke them"; description
    // or else the body's first lines). Nested `.claude/commands` folders are not documented.
    id: 'claude-commands',
    tool: 'claude-code',
    paths: ['.claude/commands/**/*.md'],
    load: { kind: 'command' },
    source: 'https://code.claude.com/docs/en/skills',
  },
  {
    // https://code.claude.com/docs/en/sub-agents (read 2026-12-24): "Those descriptions take up
    // context, so keep them short ... move detail into each subagent's system prompt, which only
    // loads when that subagent runs"; "every .claude/agents/ between there and the repository
    // root is scanned" (nested folders: conditional, like a nested CLAUDE.md); "Claude Code scans
    // .claude/agents/ and ~/.claude/agents/ recursively"; "No name: Claude Code treats the file as
    // documentation kept beside your agents" and "A name but no description: Claude Code skips
    // the file" (not claimed).
    id: 'claude-agents',
    tool: 'claude-code',
    paths: ['**/.claude/agents/**/*.md'],
    load: { kind: 'agent', root: '.claude/agents', requireName: true },
    source: 'https://code.claude.com/docs/en/sub-agents',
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
    // https://docs.github.com/en/copilot/concepts/customizations/agent-skills (read 2026-12-24
    // from its source in github/docs; docs.github.com is not reachable here): "Project skills,
    // stored in your repository (.github/skills, .claude/skills, or .agents/skills)"; "Copilot
    // will decide when to use your skills based on your prompt and the skill's description. When
    // Copilot chooses to use a skill, the SKILL.md file will be injected in the agent's context".
    // Root `.github` only, as for Copilot instructions. Its reads of `.claude/skills` and
    // `.agents/skills` are not modelled (spec §3). Its "Creating and adding a skill"
    // (data/reusables/copilot/creating-adding-skills.md): "**description** (required): A
    // description of what the skill does, and when Copilot should use it": no first-paragraph
    // fallback.
    id: 'copilot-skills',
    tool: 'copilot',
    paths: ['.github/skills/*/**'],
    load: { kind: 'skill', roots: ['.github/skills'], requireDescription: true },
    source: 'https://docs.github.com/en/copilot/concepts/customizations/agent-skills',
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
    // https://docs.grok.com/build/agents-window/skills (cursor.com redirects there; read
    // 2026-12-22): `.agents/skills/` and `.cursor/skills/` "anywhere inside your repository";
    // nested ones are scoped to their directory. Descriptions: always at the root, else
    // conditional (CD-41).
    id: 'cursor-skills',
    tool: 'cursor',
    paths: ['**/.cursor/skills/*/**', '**/.agents/skills/*/**'],
    load: { kind: 'skill', roots: ['.cursor/skills', '.agents/skills'] },
    source: 'https://docs.grok.com/build/agents-window/skills',
  },
  {
    // https://docs.grok.com/build/agents-window/subagents (cursor.com redirects there; read
    // 2026-12-24): project subagents live in `.cursor/agents/`; `description` is the "Short
    // description shown in Task tool hints. Agent reads this to decide delegation"; `name` is
    // optional ("Derived from filename"). Subfolders and nested project folders are not
    // documented: root, direct children only. Its read of `.claude/agents/` is not modelled.
    id: 'cursor-agents',
    tool: 'cursor',
    paths: ['.cursor/agents/*.md'],
    load: { kind: 'agent', root: '.cursor/agents' },
    source: 'https://docs.grok.com/build/agents-window/subagents',
  },
  {
    // https://opencode.ai/docs/skills (read 2026-12-24 from its source in the anomalyco/opencode
    // repo, formerly sst/opencode, services/site/src/docs/content/skills.mdx; opencode.ai is not
    // reachable here): "Project | .opencode/skills"; "For project sources, OpenCode searches from
    // the current directory to the filesystem root" (nested folders: conditional); "OpenCode
    // lists permitted skills that have a description ... The list includes only the ID, name,
    // and description, not the full Markdown body"; "skills without one are not advertised" (no
    // first-paragraph fallback). Layout: "Markdown files must be at the source root, such as
    // `skills/review.md`"; "Files named exactly `SKILL.md` can be nested in grouping
    // directories, such as `skills/git-release/SKILL.md` or `skills/teams/release/SKILL.md`";
    // "A directory containing `SKILL.md` is one skill. OpenCode does not search inside it for
    // more skills"; "Hidden files and directories and `node_modules` are skipped"; "Search stops
    // six directories below the source root"; "The file path determines the skill ID". Beyond
    // the page, from the code at anomalyco/opencode@8d3fd1b49fa0bb8104e7e36d9cb8fdb79dac12dc:
    // packages/core/src/config/plugin/skill-scan.ts L18 also skips `FSUtil.ignoredDirectories`
    // (packages/util/src/fs-util.ts L259: node_modules, .git, .venv, venv, __pycache__);
    // skill-scan.ts L29-33 stops at a source-root `SKILL.md` (the source is one skill);
    // skill-scan.ts L45 sorts the files, skill-file.ts L44-47 derives the ID, and
    // config/plugin/skill.ts L238-239 keeps the last file per ID (see `groupedSurvivors`).
    id: 'opencode-skills',
    tool: 'opencode',
    paths: ['**/.opencode/skills/**'],
    load: {
      kind: 'skill',
      roots: ['.opencode/skills'],
      requireDescription: true,
      grouped: true,
    },
    source: 'https://opencode.ai/docs/skills',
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

/**
 * The longest run of characters a glob matches literally: every path it matches contains it, so
 * a path without it is rejected before the regex runs (CD-44: discovery tests every walked path
 * against every glob). Read as `globToRegExp` reads the glob: a leading `**` segment and its slash are optional; `**`, `*`
 * and `?` are wildcards.
 */
export function globLiteral(glob: string): string {
  let longest = '';
  let run = '';
  const end = () => {
    if (run.length > longest.length) longest = run;
    run = '';
  };
  for (let i = 0; i < glob.length; i++) {
    if (glob.startsWith('**/', i)) {
      end();
      i += 2;
    } else if (glob.startsWith('**', i)) {
      end();
      i += 1;
    } else if (glob[i] === '*' || glob[i] === '?') end();
    else run += glob[i];
  }
  end();
  return longest;
}

const compiled = new Map<string, { re: RegExp; literal: string }>();
function matcher(glob: string): { re: RegExp; literal: string } {
  let m = compiled.get(glob);
  if (!m) compiled.set(glob, (m = { re: globToRegExp(glob), literal: globLiteral(glob) }));
  return m;
}

export function entryMatches(entry: RegistryEntry, path: string): boolean {
  return entry.paths.some((glob) => {
    const { re, literal } = matcher(glob);
    return path.includes(literal) && re.test(path);
  });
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

const skillDirRes = new Map<string, RegExp>();

/**
 * The skill folder a path belongs to (`<dir>/<root>/<name>` for one of `roots`), or null.
 * The innermost match wins.
 */
export function skillDir(
  path: string,
  roots: readonly string[] = ['.claude/skills'],
): string | null {
  const key = roots.join('\0');
  let re = skillDirRes.get(key);
  if (!re) {
    const alt = roots.map((r) => r.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
    skillDirRes.set(key, (re = new RegExp(`^((?:.*/)?(?:${alt})/[^/]+)/`)));
  }
  const m = re.exec(path);
  return m ? m[1]! : null;
}

/** How many folders below a root a grouped (OpenCode) skill's `SKILL.md` may sit. */
export const MAX_SKILL_DEPTH = 6;

const sourceRes = new Map<string, RegExp>();

/** A path split at its innermost root: the root's path and the segments below it, or null. */
function belowRoot(path: string, roots: readonly string[]): [string, string[]] | null {
  const key = roots.join('\0');
  let re = sourceRes.get(key);
  if (!re) {
    const alt = roots.map((r) => r.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
    sourceRes.set(key, (re = new RegExp(`^((?:.*/)?(?:${alt}))/(.+)$`)));
  }
  const m = re.exec(path);
  return m ? [m[1]!, m[2]!.split('/')] : null;
}

/**
 * Skipped by OpenCode's skill search: hidden entries and `FSUtil.ignoredDirectories`
 * (anomalyco/opencode@8d3fd1b packages/core/src/config/plugin/skill-scan.ts L18;
 * packages/util/src/fs-util.ts L259: `["node_modules", ".git", ".venv", "venv", "__pycache__"]`).
 */
const OPENCODE_IGNORED: ReadonlySet<string> = new Set([
  'node_modules',
  '.git',
  '.venv',
  'venv',
  '__pycache__',
]);
const skippedSegment = (segment: string): boolean =>
  segment.startsWith('.') || OPENCODE_IGNORED.has(segment);

/**
 * The file that defines the skill a path belongs to (its `SKILL.md`, or a grouped root's flat
 * Markdown file itself), or null when the path is in no skill.
 */
function skillMain(
  rule: Extract<LoadRule, { kind: 'skill' }>,
  path: string,
  isFile: (path: string) => boolean,
): string | null {
  if (!rule.grouped) {
    const dir = skillDir(path, rule.roots);
    return dir !== null && isFile(`${dir}/SKILL.md`) ? `${dir}/SKILL.md` : null;
  }
  const split = belowRoot(path, rule.roots);
  if (!split) return null;
  const [root, rest] = split;
  // A `SKILL.md` in the source root makes the source one skill (skill-scan.ts L29-33, depth 0).
  if (isFile(`${root}/SKILL.md`)) return `${root}/SKILL.md`;
  if (rest.length === 1) return !skippedSegment(rest[0]!) && rest[0]!.endsWith('.md') ? path : null;
  for (let i = 1; i < rest.length && i <= MAX_SKILL_DEPTH; i++) {
    if (skippedSegment(rest[i - 1]!)) return null;
    const main = `${root}/${rest.slice(0, i).join('/')}/SKILL.md`;
    if (isFile(main)) return main;
  }
  return null;
}

/**
 * A grouped (OpenCode) skill file's path-derived ID (skill-file.ts L44-47): a flat file's name
 * without `.md`, otherwise its folder's name (the source's own for a source-root `SKILL.md`).
 */
function groupedId(root: string, main: string): string {
  const slash = main.lastIndexOf('/');
  const dir = main.slice(0, slash);
  const base = main.slice(slash + 1);
  if (dir === root && base !== 'SKILL.md') return base.slice(0, -'.md'.length);
  return dir.slice(dir.lastIndexOf('/') + 1);
}

const survivorCache = new WeakMap<readonly string[], Map<string, Set<string>>>();

/**
 * The grouped skill files that keep their ID, by rule. OpenCode scans each source into
 * `files.toSorted()` (skill-scan.ts L45, UTF-16 code-unit order of the full path) and stores
 * them with `skills.set(skill.id, skill)` in that order (config/plugin/skill.ts L197-212,
 * L238-239), so of two files in one source with the same ID the one whose path sorts last
 * wins. A later file OpenCode skips (empty, or frontmatter it cannot parse) is still counted
 * as the winner here: the overridden description is then not charged (an undercount).
 */
function groupedSurvivors(
  rule: Extract<LoadRule, { kind: 'skill' }>,
  files: readonly string[],
  isFile: (path: string) => boolean,
): Set<string> {
  let byRule = survivorCache.get(files);
  if (!byRule) survivorCache.set(files, (byRule = new Map()));
  const key = rule.roots.join('\0');
  let survivors = byRule.get(key);
  if (survivors) return survivors;
  const winners = new Map<string, string>();
  for (const path of [...files].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))) {
    if (skillMain(rule, path, isFile) !== path) continue;
    const root = belowRoot(path, rule.roots)![0];
    winners.set(`${root}\0${groupedId(root, path)}`, path);
  }
  byRule.set(key, (survivors = new Set(winners.values())));
  return survivors;
}

/**
 * Whether an entry claims a file it matches, from paths alone, so it is decided before the file
 * is read: a skill entry claims only files of a skill (a `.claude/skills/<name>/` folder with a
 * `SKILL.md`, or for a grouped root the layout `grouped` describes).
 */
export function entryClaims(
  entry: RegistryEntry,
  path: string,
  isFile: (path: string) => boolean,
): boolean {
  if (entry.load.kind !== 'skill') return true;
  return skillMain(entry.load, path, isFile) !== null;
}

/**
 * Apply an entry's load rule to a file it matches. Returns null when the entry does not claim
 * the file after all (a file in a `.claude/skills/<name>/` folder without a `SKILL.md`).
 * `isFile` tells whether a root-relative path is a discovered file. `text` is the file's text,
 * for a skill without a `description` (its first paragraph stands in, as in Claude Code).
 * `files`, every discovered path, lets a grouped (OpenCode) skill that another file in its
 * source overrides by ID go uncharged; without it no override is resolved.
 */
export function applyEntry(
  entry: RegistryEntry,
  path: string,
  frontmatter: Frontmatter,
  isFile: (path: string) => boolean,
  text = '',
  files?: readonly string[],
): EntryLoad | null {
  const rule = entry.load;
  switch (rule.kind) {
    case 'fixed':
      return { load: rule.load };
    case 'root-or-nested':
      return { load: rule.root.includes(path) ? 'always' : 'conditional' };
    case 'frontmatter': {
      if (rule.nested && !path.startsWith(rule.nested.root)) return { load: rule.nested.load };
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
      const main = skillMain(rule, path, isFile);
      if (main === null) return null;
      if (path !== main) return { load: 'on-demand' };
      const atRoot = rule.roots.some((r) => path.startsWith(`${r}/`));
      const at = atRoot ? 'always' : 'conditional';
      if (rule.requireDescription && usableDescription(frontmatter) === null) {
        return { load: 'on-demand' };
      }
      if (rule.grouped && files && !groupedSurvivors(rule, files, isFile).has(path)) {
        return { load: 'on-demand' };
      }
      return describedSkill(frontmatter, text, at);
    }
    case 'command':
      return describedSkill(frontmatter, text, 'always');
    case 'agent': {
      const description = usableDescription(frontmatter);
      if (rule.requireName && (!isAgentName(frontmatter.name) || description === null)) {
        return null;
      }
      if (description === null) return { load: 'on-demand' };
      const at = path.startsWith(`${rule.root}/`) ? 'always' : 'conditional';
      return { load: 'on-demand', descriptionLoad: at, description };
    }
  }
}

/**
 * A `name` Claude Code accepts for a subagent: a string that does not start with `-`, holds no
 * `:` and has at most 256 characters (its sub-agents page, "Subagent files Claude Code skips").
 */
function isAgentName(name: Frontmatter[string] | undefined): boolean {
  if (typeof name !== 'string') return false;
  const n = name.trim();
  return n !== '' && !n.startsWith('-') && !n.includes(':') && n.length <= 256;
}

/** A skill file's load: on-demand, its description loaded at `at` unless model invocation is off. */
function describedSkill(
  frontmatter: Frontmatter,
  text: string,
  at: 'always' | 'conditional',
): EntryLoad {
  const description = usableDescription(frontmatter) ?? firstParagraph(text);
  if (isTrue(frontmatter['disable-model-invocation'])) return { load: 'on-demand', description };
  return { load: 'on-demand', descriptionLoad: at, description };
}
