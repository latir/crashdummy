/**
 * `crashdummy-docs record` (spec §15): the hook command. It reads the hook's JSON on stdin,
 * takes only the path or name being opened, and appends it when it is a file the audit knows.
 * It prints nothing, ever: a `UserPromptExpansion` hook's output is added to the conversation,
 * and an error message could quote the input.
 */
import { realpathSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { isMarkdownLike, type GitRunner } from '../discover.js';
import { inventoryOf } from './inventory.js';
import { HARNESS, appendLog, dateOf, isInside, logPath, repoOf, type Repo } from './log.js';
import { resolveRef, trackable, type Ref } from './match.js';

/** Markdown-like paths, and Markdown-like only: a source file or `.env` is dropped here. */
export function refOfHook(input: unknown): Ref | null {
  const hook = (input ?? {}) as Record<string, unknown>;
  const text = (v: unknown) => (typeof v === 'string' && v !== '' ? v : null);
  if (hook.hook_event_name === 'UserPromptExpansion') {
    // `command_args` and `prompt` hold what the person typed: never read.
    const name = hook.expansion_type === 'slash_command' ? text(hook.command_name) : null;
    return name === null ? null : { skill: name };
  }
  if (hook.hook_event_name !== 'PreToolUse') return null;
  const args = (hook.tool_input ?? {}) as Record<string, unknown>;
  if (hook.tool_name === 'Read') {
    const file = text(args.file_path);
    return file !== null && isMarkdownLike(file) ? { file } : null;
  }
  if (hook.tool_name === 'Skill') {
    const skill = text(args.skill);
    return skill === null ? null : { skill };
  }
  if (hook.tool_name === 'Agent' || hook.tool_name === 'Task') {
    const agent = text(args.subagent_type);
    return agent === null ? null : { agent };
  }
  return null;
}

/** An absolute path as the repository-relative path the inventory uses, or null outside it. */
function insideRepo(file: string, top: string, cwd: string): string | null {
  let path = isAbsolute(file) ? file : resolve(cwd, file);
  try {
    // The directory above may be reached through a link (/tmp on macOS).
    if (!isInside(top, path)) path = realpathSync(path);
  } catch {
    return null;
  }
  return isInside(top, path) ? relative(top, path).split(sep).join('/') : null;
}

/**
 * The working tree a read happened in: a git worktree of the project (Claude Code makes them
 * under `.claude/worktrees/`) has its own top, and its paths are logged from there.
 */
function treeOf(file: string, project: Repo, git: GitRunner): string {
  try {
    const at = repoOf(dirname(file), git);
    return at.key === project.key ? at.top : project.top;
  } catch {
    return project.top;
  }
}

export interface RecordOptions {
  cwd: string;
  env: NodeJS.ProcessEnv;
  git: GitRunner;
  now: Date;
}

export function record(stdin: string, options: RecordOptions): void {
  try {
    const input = JSON.parse(stdin) as { cwd?: unknown };
    let ref = refOfHook(input);
    if (ref === null) return;
    const cwd = typeof input.cwd === 'string' ? input.cwd : options.cwd;
    const repo = repoOf(options.env.CLAUDE_PROJECT_DIR || cwd, options.git);
    let top = repo.top;
    if ('file' in ref) {
      const path = resolve(cwd, ref.file);
      top = treeOf(path, repo, options.git);
      const file = insideRepo(path, top, cwd);
      if (file === null) return;
      ref = { file };
    }
    const inventory = inventoryOf(top, options.git);
    const file = resolveRef(
      ref,
      trackable(inventory.files, inventory.aliases),
      inventory.read,
      inventory.real,
    );
    if (file === null) return;
    appendLog(logPath(repo, options.env), [
      { v: 1, file, date: dateOf(options.now), harness: HARNESS },
    ]);
  } catch {
    // A hook must never fail the agent's tool call, or say why: the message could quote input.
  }
}
