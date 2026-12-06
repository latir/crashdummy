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

/** The frontmatter block at the start of `text`, or null when there is none. */
export function frontmatterBlock(text: string): string | null {
  const body = text.startsWith('﻿') ? text.slice(1) : text;
  const lines = body.split(/\r?\n/);
  if (lines[0]?.trimEnd() !== '---') return null;
  const end = lines.findIndex((line, i) => i > 0 && /^(---|\.\.\.)\s*$/.test(line));
  if (end === -1) return null;
  return lines.slice(1, end).join('\n');
}

/** Parse the frontmatter at the start of `text`. Empty object when there is none. */
export function readFrontmatter(text: string): Frontmatter {
  const block = frontmatterBlock(text);
  return block === null ? {} : parseFrontmatter(block);
}

/** Parse the inside of a frontmatter block (without the `---` lines). */
export function parseFrontmatter(block: string): Frontmatter {
  const out: Frontmatter = {};
  const lines = block.split(/\r?\n/);
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    i++;
    if (/^\s/.test(line) || line.trim() === '' || line.startsWith('#')) continue;
    const m = KEY.exec(line.trimEnd());
    if (!m) continue;
    const key = m[1]!;
    const raw = stripComment(m[2] ?? '').trim();

    // A block that belongs to this key: indented lines (or `- ` items at column 0).
    const block: string[] = [];
    while (i < lines.length) {
      const next = lines[i]!;
      if (next.trim() === '' || /^\s/.test(next) || /^-(\s|$)/.test(next)) {
        block.push(next);
        i++;
      } else break;
    }
    while (block.length > 0 && block[block.length - 1]!.trim() === '') block.pop();

    if (raw === '') {
      const items = block.filter((l) => l.trim() !== '' && !l.trim().startsWith('#'));
      if (items.length > 0 && items.every((l) => /^\s*-(\s|$)/.test(l))) {
        out[key] = items.map((l) => scalarString(stripComment(l.trim().slice(1)).trim()));
      } else if (items.length === 0) {
        out[key] = '';
      }
      // A nested map: not supported, skipped.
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
    const continuation = block.map((l) => l.trim()).filter((l) => l !== '');
    const quoted = raw.startsWith('"') || raw.startsWith("'");
    out[key] = scalar(quoted ? raw : [raw, ...continuation].join(' '));
  }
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
  for (const ch of inner) {
    if (quote) {
      current += ch;
      if (ch === quote) quote = null;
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

/** A `#` comment after a value, outside quotes. */
function stripComment(value: string): string {
  let quote: string | null = null;
  for (let i = 0; i < value.length; i++) {
    const ch = value[i]!;
    if (quote) {
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      if (i === 0 || /\s/.test(value[i - 1]!)) quote = ch;
    } else if (ch === '#' && (i === 0 || /\s/.test(value[i - 1]!))) {
      return value.slice(0, i);
    }
  }
  return value;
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
