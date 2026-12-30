#!/usr/bin/env node
/**
 * Optional, and not part of the published package: turns this repository's past Claude Code
 * sessions into usage lines for `crashdummy-docs import`. Read it before you run it.
 *
 *   node claude-code-history.mjs /path/to/repo --dry-run          # which files it would open
 *   node claude-code-history.mjs /path/to/repo > history.jsonl    # then look at the file
 *   crashdummy-docs import /path/to/repo < history.jsonl
 *
 * It does read your session files, which hold whole conversations. It prints only: the path of a
 * Markdown file in this repository that was read, the name of a skill, command or subagent
 * that was run, and the date. No network, no writes: output goes to stdout.
 *
 * Claude Code does not document the session file format, so an update may break this. Lines it
 * does not understand are skipped.
 */
import { createReadStream, existsSync, readdirSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { createInterface } from 'node:readline';

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const asGiven = resolve(args.find((a) => !a.startsWith('--')) ?? process.env.PWD ?? '.');
const repo = realpathSync(asGiven);
// Sessions started through a link are filed under the link's path.
const roots = [...new Set([repo, asGiven])];
const projects = join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'projects');

/** Claude Code names a project's folder after its path, other characters replaced by `-`. */
const encoded = roots.map((root) => root.replace(/[^a-zA-Z0-9]/g, '-'));

function sessionFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sessionFiles(path);
    return entry.name.endsWith('.jsonl') ? [path] : [];
  });
}

// This repository's folder and its subdirectories' folders. A sibling such as `repo-2` shares
// the prefix, so each line's own directory is checked too.
const files = (existsSync(projects) ? readdirSync(projects) : [])
  .filter((name) => encoded.some((e) => name === e || name.startsWith(`${e}-`)))
  .flatMap((name) => sessionFiles(join(projects, name)))
  .sort();

/** `path` relative to the repository with forward slashes, or null outside it. */
function inRepo(path) {
  for (const root of roots) {
    const rel = relative(root, path);
    if (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) continue;
    // A git worktree Claude Code made: the same file of this repository.
    return rel
      .split(sep)
      .join('/')
      .replace(/^\.claude\/worktrees\/[^/]+\//, '');
  }
  return null;
}

/** A skill, command or subagent name: no spaces, so no sentence can pass. */
const NAME = /^\w[\w.:/-]{0,255}$/;
const named = (key, value) =>
  typeof value === 'string' && NAME.test(value) ? [{ [key]: value }] : [];

function opens(line) {
  const content = line.message?.content;
  // A typed `/name` is a user message that starts with the command's tags.
  if (line.type === 'user' && typeof content === 'string') {
    if (!/^<command-(name|message)>/.test(content)) return [];
    const name = /<command-name>\/?([^<]*)<\/command-name>/.exec(content)?.[1];
    return named('skill', name);
  }
  if (line.type !== 'assistant' || !Array.isArray(content)) return [];
  return content.flatMap((block) => {
    if (block?.type !== 'tool_use') return [];
    const input = block.input ?? {};
    if (block.name === 'Skill') return named('skill', input.skill);
    if (block.name === 'Agent' || block.name === 'Task') return named('agent', input.subagent_type);
    if (block.name !== 'Read' || typeof input.file_path !== 'string') return [];
    if (!/\.(md|mdc|markdown)$/i.test(input.file_path)) return [];
    const file = inRepo(resolve(line.cwd, input.file_path));
    return file === null ? [] : [{ file }];
  });
}

if (dryRun) {
  console.log(files.join('\n') || `No session files for ${repo} under ${projects}`);
} else {
  const out = new Set();
  for (const path of files) {
    const lines = createInterface({ input: createReadStream(path), crlfDelay: Infinity });
    for await (const text of lines) {
      try {
        const line = JSON.parse(text);
        if (typeof line.cwd !== 'string' || inRepo(line.cwd) === null) continue;
        const date = new Date(line.timestamp).toISOString().slice(0, 10);
        for (const open of opens(line)) {
          out.add(JSON.stringify({ v: 1, ...open, date, harness: 'claude-code' }));
        }
      } catch {
        // not a line this understands: skipped, and never printed
      }
    }
  }
  for (const line of [...out].sort()) console.log(line);
  console.error(
    `${out.size} lines from ${files.length} session files. Check them before importing.`,
  );
}
