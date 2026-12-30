/**
 * Which discovered file an open refers to (spec §15). Only a file the audit already knows can
 * be the answer, so nothing else can reach the log.
 */
import { readFrontmatter } from '../frontmatter.js';
import { REGISTRY } from '../registry.js';
import type { AgentFile } from '../report.js';

/** What a hook or a history line names: a path, a skill or command, or a subagent. */
export type Ref = { file: string } | { skill: string } | { agent: string };

const CLAUDE_ENTRIES: ReadonlySet<string> = new Set(
  REGISTRY.filter((e) => e.tool === 'claude-code').map((e) => e.id),
);

/**
 * Files whose opens mean something: Claude Code reads them, and only when it chooses to.
 * A file that also loads automatically, under this path or another, is never "unused".
 */
export function trackable(
  files: readonly AgentFile[],
  aliases: ReadonlyMap<string, readonly string[]>,
): AgentFile[] {
  const load = new Map(files.map((f) => [f.path, f.load]));
  return files.filter(
    (f) =>
      f.harnesses.some((h) => CLAUDE_ENTRIES.has(h)) &&
      (aliases.get(f.path) ?? [f.path]).every((p) => (load.get(p) ?? 'on-demand') === 'on-demand'),
  );
}

export const SKILL_FILE = /^(?:(.*)\/)?\.claude\/skills\/([^/]+)\/SKILL\.md$/;
const COMMAND_FILE = /^(?:.*\/)?\.claude\/commands\/(?:.*\/)?([^/]+)\.md$/;
const AGENT_FILE = /^(?:.*\/)?\.claude\/agents\/.*\.md$/;

export function resolveRef(
  ref: Ref,
  files: readonly AgentFile[],
  read: (path: string) => string,
  real: (path: string) => string,
): string | null {
  const byPath = new Set(files.map((f) => f.path));
  /** The one file among the candidates (links to it included), or null: none, or ambiguous. */
  const only = (found: readonly AgentFile[]) =>
    new Set(found.map((f) => real(f.path))).size === 1 ? found[0]!.path : null;
  if ('file' in ref) {
    if (byPath.has(ref.file)) return ref.file;
    // The same file by another path: behind `.claude/skills -> ../skills`, say. The answer is
    // still a path discovery found.
    const target = real(ref.file);
    return files.find((f) => real(f.path) === target)?.path ?? null;
  }
  const named = (path: string) => readFrontmatter(read(path)).name;
  if ('agent' in ref) {
    const agents = files.filter((f) => AGENT_FILE.test(f.path));
    // Claude Code knows a subagent by its declared name, not its file name.
    return only(agents.filter((f) => named(f.path) === ref.agent));
  }
  // `apps/web:deploy` names a skill below a directory; a plugin's prefix matches no directory.
  const name = ref.skill.replace(/^\//, '');
  const colon = name.lastIndexOf(':');
  const dir = colon === -1 ? '' : `${name.slice(0, colon)}/`;
  const base = name.slice(colon + 1);
  const direct = [
    `${dir}.claude/skills/${base}/SKILL.md`,
    `${dir}.claude/commands/${base}.md`,
    `.claude/commands/${name.replaceAll(':', '/')}.md`,
  ].find((p) => byPath.has(p));
  if (direct !== undefined) return direct;
  if (colon !== -1) return null;
  const commands = files.filter((f) => COMMAND_FILE.exec(f.path)?.[1] === name);
  if (commands.length > 0) return only(commands);
  const skills = files.filter((f) => SKILL_FILE.test(f.path));
  const declared = skills.filter((f) => named(f.path) === name);
  // A skill below the root is called by its folder's name when no other has it.
  return only(
    declared.length > 0 ? declared : skills.filter((f) => SKILL_FILE.exec(f.path)![2] === name),
  );
}
