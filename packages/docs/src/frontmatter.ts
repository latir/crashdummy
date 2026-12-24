/**
 * A tiny reader for the YAML frontmatter agent files use (cursor rules, Claude rules and skills,
 * Copilot and Windsurf instructions). It reads a subset of YAML, enough for loading rules:
 *
 * - `key: value` scalars; `true`/`false` become booleans, everything else stays a string
 * - single- and double-quoted strings
 * - string lists, inline (`[a, "b"]`) or as a block of `- item` lines
 * - block scalars (`|`, `>`, with optional `-`/`+`), joined as YAML would
 *
 * Nested maps, anchors and multi-document streams are not supported: their keys are skipped.
 * No dependency, so it never fails a run: text it cannot read is ignored.
 */

export type FrontmatterValue = string | boolean | string[];
export type Frontmatter = Record<string, FrontmatterValue>;

const KEY = /^([A-Za-z_][\w-]*)\s*:(?:\s+(.*))?$/;

/** Keys a parsed frontmatter has but whose values could not be read (nested maps). */
const unreadKeys = new WeakMap<Frontmatter, Set<string>>();

/** Whether `key` is written in the frontmatter, even with a value that could not be read. */
export function hasKey(frontmatter: Frontmatter, key: string): boolean {
  return Object.hasOwn(frontmatter, key) || (unreadKeys.get(frontmatter)?.has(key) ?? false);
}

/** The frontmatter block at the start of `text`, or null when there is none. */
export function frontmatterBlock(text: string): string | null {
  const body = text.startsWith('﻿') ? text.slice(1) : text;
  const lines = body.split(/\r?\n/);
  if (lines[0]?.trimEnd() !== '---') return null;
  const end = lines.findIndex((line, i) => i > 0 && /^(---|\.\.\.)\s*$/.test(line));
  if (end === -1) return null;
  return lines.slice(1, end).join('\n');
}

/** The text after the frontmatter block (all of `text` when there is none). */
export function bodyOf(text: string): string {
  const body = text.startsWith('﻿') ? text.slice(1) : text;
  const lines = body.split(/\r?\n/);
  if (lines[0]?.trimEnd() !== '---') return body;
  const end = lines.findIndex((line, i) => i > 0 && /^(---|\.\.\.)\s*$/.test(line));
  return end === -1 ? body : lines.slice(end + 1).join('\n');
}

/**
 * The frontmatter `description` when a harness can use it: a string that is not blank. One
 * predicate for discovery and the dead-token measure, so they agree on which text is loaded.
 */
export function usableDescription(frontmatter: Frontmatter): string | null {
  const own = frontmatter.description;
  return typeof own === 'string' && own.trim() !== '' ? own : null;
}

/**
 * The first paragraph of the markdown body: its first run of non-blank lines that are not
 * headings. Empty when there is none. Claude Code uses it when a skill has no `description`.
 */
export function firstParagraph(text: string): string {
  const lines: string[] = [];
  for (const line of bodyOf(text).split('\n')) {
    const blank = line.trim() === '' || /^ {0,3}#{1,6}(\s|$)/.test(line);
    if (!blank) lines.push(line.trim());
    else if (lines.length > 0) break;
  }
  return lines.join('\n');
}

/** Parse the frontmatter at the start of `text`. Empty object when there is none. */
export function readFrontmatter(text: string): Frontmatter {
  const block = frontmatterBlock(text);
  return block === null ? {} : parseFrontmatter(block);
}

/** Parse the inside of a frontmatter block (without the `---` lines). */
export function parseFrontmatter(block: string): Frontmatter {
  const out: Frontmatter = {};
  const unread = new Set<string>();
  const lines = block.split(/\r?\n/);
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    i++;
    if (/^\s/.test(line) || line.trim() === '' || line.startsWith('#')) continue;
    const m = KEY.exec(line.trimEnd());
    if (!m) continue;
    const key = m[1]!;
    // A repeated key: the last wins, whether it can be read or not.
    delete out[key];
    unread.delete(key);
    const raw = stripComment(m[2] ?? '').trim();

    // A block that belongs to this key: indented lines (or `- ` items at column 0). Before a
    // list or map, comment-only lines at column 0 do not end it.
    const block: string[] = [];
    while (i < lines.length) {
      const next = lines[i]!;
      if (
        next.trim() === '' ||
        /^\s/.test(next) ||
        /^-(\s|$)/.test(next) ||
        (raw === '' && next.startsWith('#'))
      ) {
        block.push(next);
        i++;
      } else break;
    }
    while (block.length > 0 && /^(\s*|#.*)$/.test(block[block.length - 1]!)) block.pop();

    if (raw === '') {
      const items = block.filter((l) => l.trim() !== '' && !l.trim().startsWith('#'));
      if (items.length > 0 && items.every((l) => /^\s*-(\s|$)/.test(l))) {
        out[key] = items.map((l) => scalarString(stripComment(l.trim().slice(1)).trim()));
      } else if (items.length === 0) {
        out[key] = '';
      } else {
        unread.add(key); // a nested map: not supported, but the key is there
      }
      continue;
    }
    const blockScalar = /^([|>])([+-]?)$/.exec(raw);
    if (blockScalar) {
      out[key] = foldBlock(block, blockScalar[1] === '>', blockScalar[2] ?? '');
      continue;
    }
    if (raw.startsWith('[') && raw.endsWith(']')) {
      out[key] = splitInlineList(raw.slice(1, -1));
      continue;
    }
    // A plain scalar may continue on indented lines (folded into one line).
    const continuation = block.map((l) => stripPlainComment(l).trim()).filter((l) => l !== '');
    const quoted = raw.startsWith('"') || raw.startsWith("'");
    out[key] = scalar(quoted ? raw : [raw, ...continuation].join(' '));
  }
  if (unread.size > 0) unreadKeys.set(out, unread);
  return out;
}

/** One scalar: quoted string, boolean, or plain string. */
function scalar(raw: string): FrontmatterValue {
  const s = raw.trim();
  if (s.length >= 2 && s.startsWith('"') && s.endsWith('"')) {
    return s
      .slice(1, -1)
      .replace(/\\(["\\/nt])/g, (_, c: string) => (c === 'n' ? '\n' : c === 't' ? '\t' : c));
  }
  if (s.length >= 2 && s.startsWith("'") && s.endsWith("'")) {
    return s.slice(1, -1).replace(/''/g, "'");
  }
  if (/^(true|True|TRUE)$/.test(s)) return true;
  if (/^(false|False|FALSE)$/.test(s)) return false;
  return s;
}

/** Inside of list items are scalars only; nested lists are kept as text. */
function scalarString(raw: string): string {
  const v = scalar(raw);
  return typeof v === 'string' ? v : String(v);
}

function splitInlineList(inner: string): string[] {
  const items: string[] = [];
  let current = '';
  let quote: string | null = null;
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i]!;
    if (quote) {
      current += ch;
      if (quote === '"' && ch === '\\' && i + 1 < inner.length) current += inner[++i];
      else if (ch === quote) quote = null; // `''` closes and reopens: same text
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
    } else if (ch === ',') {
      items.push(current.trim());
      current = '';
    } else current += ch;
  }
  if (current.trim() !== '') items.push(current.trim());
  return items.map(scalarString);
}

/**
 * Index of the quote that closes the quoted scalar opening at `start`, or -1. Skips `\x`
 * escapes in double quotes and `''` in single quotes.
 */
function quotedEnd(value: string, start: number): number {
  const q = value[start];
  for (let i = start + 1; i < value.length; i++) {
    const ch = value[i];
    if (q === '"' && ch === '\\') i++;
    else if (ch === q) {
      if (q === "'" && value[i + 1] === "'") i++;
      else return i;
    }
  }
  return -1;
}

/** A `#` comment in plain text: a `#` at the start or after whitespace, to the end. */
function stripPlainComment(value: string, from = 0): string {
  for (let i = from; i < value.length; i++) {
    if (value[i] === '#' && (i === 0 || /\s/.test(value[i - 1]!))) return value.slice(0, i);
  }
  return value;
}

/**
 * A `#` comment after an inline `[...]` list: quoted items (with their `\"` and `''` escapes)
 * are skipped, so a `#` inside quotes stays. A quote opens an item only at its start.
 */
function stripFlowComment(value: string, from: number): string {
  for (let i = from; i < value.length; i++) {
    const ch = value[i]!;
    if ((ch === '"' || ch === "'") && /[[,\s]/.test(value[i - 1] ?? '[')) {
      const end = quotedEnd(value, i);
      if (end === -1) return value;
      i = end;
    } else if (ch === '#' && /\s/.test(value[i - 1] ?? ' ')) return value.slice(0, i);
  }
  return value;
}

/** A `#` comment after a value; a value that starts quoted is skipped up to its closing quote. */
function stripComment(value: string): string {
  const start = value.length - value.trimStart().length;
  const q = value[start];
  if (q === '[') return stripFlowComment(value, start + 1);
  if (q !== '"' && q !== "'") return stripPlainComment(value);
  const end = quotedEnd(value, start);
  return end === -1 ? value : stripPlainComment(value, end + 1);
}

function foldBlock(lines: readonly string[], folded: boolean, chomp: string): string {
  const indents = lines.filter((l) => l.trim() !== '').map((l) => /^\s*/.exec(l)![0].length);
  const indent = indents.length > 0 ? Math.min(...indents) : 0;
  const body = lines.map((l) => l.slice(indent));
  let text = folded
    ? body.reduce((acc, line, i) => {
        if (i === 0) return line;
        if (line === '') return `${acc}\n`;
        return acc.endsWith('\n') || acc === '' ? acc + line : `${acc} ${line}`;
      }, '')
    : body.join('\n');
  if (chomp === '-') text = text.replace(/\n+$/, '');
  else if (text !== '') text = `${text.replace(/\n+$/, '')}\n`;
  return text;
}
