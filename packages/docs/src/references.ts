/**
 * References one agent file makes to another (spec §3, "Followed references"): `@path` imports
 * and relative markdown links (and Cursor `mdc:` links). All are ignored inside code spans and
 * fenced code blocks.
 */
import { posix } from 'node:path';

/** Marks the backticks of a one-line single-backtick code span in `proseLines(text, true)`. */
export const SPAN_MARK = '\0';

/** Blockquote markers at the start of a line (`> `, nested `> > `): their count and length. */
export function quotePrefix(line: string): { depth: number; length: number } {
  const m = /^(?: {0,3}> ?)*/.exec(line)![0];
  return { depth: (m.match(/>/g) ?? []).length, length: m.length };
}

/**
 * The text of a markdown file with fenced code blocks and inline code spans blanked out, so
 * references inside code are not seen. One entry per line: line numbers are kept. Fences inside
 * blockquotes count too; such a fence also ends where its blockquote ends.
 *
 * With `markSpans`, each code span opened and closed by a single backtick on one line keeps
 * `SPAN_MARK` in place of its two backticks, so a caller can find exactly those spans (a
 * backtick inside a longer span is content, never a delimiter). Positions are unchanged.
 *
 * Memoized per text (CD-44): discovery and several checks ask for the same file's lines, about
 * eight times per agent file. The result is frozen, so no caller can change a shared one.
 */
export function proseLines(text: string, markSpans = false): readonly string[] {
  const cache = markSpans ? markedCache : plainCache;
  let lines = cache.get(text);
  if (lines === undefined) {
    if (cache.size >= PROSE_CACHE_LIMIT) cache.clear();
    cache.set(text, (lines = Object.freeze(computeProseLines(text, markSpans))));
  }
  return lines;
}

/** Texts kept by the `proseLines` caches before they are emptied: agent files, not sources. */
const PROSE_CACHE_LIMIT = 2048;
const plainCache = new Map<string, readonly string[]>();
const markedCache = new Map<string, readonly string[]>();

function computeProseLines(text: string, markSpans: boolean): string[] {
  const out: string[] = [];
  // Consecutive prose lines: a code span may cross line breaks inside one, never out of it.
  let paragraph: string[] = [];
  const flush = () => {
    if (paragraph.length > 0)
      for (const l of maskCodeSpans(paragraph.join('\n'), markSpans).split('\n')) out.push(l);
    paragraph = [];
  };
  let fence: { char: string; length: number; depth: number } | null = null;
  for (const line of text.split(/\r?\n/)) {
    const quote = quotePrefix(line);
    const content = line.slice(quote.length);
    if (fence && quote.depth >= fence.depth) {
      const close = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(content)?.[1];
      if (close && close[0] === fence.char && close.length >= fence.length) fence = null;
      out.push('');
      continue;
    }
    fence = null; // a blockquoted fence ends with its blockquote
    const open = /^ {0,3}(`{3,}|~{3,})/.exec(content)?.[1];
    if (open) {
      flush();
      fence = { char: open[0]!, length: open.length, depth: quote.depth };
      out.push('');
      continue;
    }
    if (content.trim() === '') {
      flush();
      out.push(line);
      continue;
    }
    paragraph.push(line);
  }
  flush();
  return out;
}

/**
 * Code spans blanked to spaces, line breaks kept (CommonMark): a backtick run opens a span that
 * ends at the next run of exactly the same length; a run with no match is literal text. A
 * backslash-escaped backtick does not open a span; inside an open span backslashes are literal.
 * Each run length keeps a cursor into its own runs, so the scan is linear.
 */
function maskCodeSpans(text: string, markSpans: boolean): string {
  const runs = [...text.matchAll(/`+/g)].map((m) => ({ at: m.index, length: m[0].length }));
  const byLength = new Map<number, number[]>();
  runs.forEach((r, k) => {
    const list = byLength.get(r.length);
    if (list) list.push(k);
    else byLength.set(r.length, [k]);
  });
  const cursor = new Map<number, number>();
  /** The first run after run `i` with exactly `length` backticks, or -1. */
  const nextRun = (i: number, length: number): number => {
    const list = byLength.get(length);
    if (!list) return -1;
    let c = cursor.get(length) ?? 0;
    while (c < list.length && list[c]! <= i) c++;
    cursor.set(length, c);
    return c < list.length ? list[c]! : -1;
  };

  let out = '';
  let pos = 0;
  for (let i = 0; i < runs.length; i++) {
    let { at, length } = runs[i]!;
    let slashes = 0;
    while (at - slashes - 1 >= pos && text[at - slashes - 1] === '\\') slashes++;
    if (slashes % 2 === 1) {
      // The first backtick is escaped: the rest of the run, if any, is the opener.
      at++;
      length--;
      if (length === 0) continue;
    }
    const j = nextRun(i, length);
    if (j === -1) continue;
    const end = runs[j]!.at + length;
    const span = text.slice(at, end);
    const masked =
      markSpans && length === 1 && !span.includes('\n')
        ? SPAN_MARK + ' '.repeat(span.length - 2) + SPAN_MARK
        : span.replace(/[^\n]/g, ' ');
    out += text.slice(pos, at) + masked;
    pos = end;
    i = j;
  }
  return out + text.slice(pos);
}

const TRAILING = /[.,;:!?)\]}>'"]+$/;

/**
 * `@path` imports, as written (Claude Code and Gemini CLI syntax). An import starts a line or
 * follows whitespace, so e-mail addresses are not imports. Each candidate is returned with and
 * without trailing punctuation; the caller keeps the first that names an existing file.
 */
export function findImports(text: string): string[][] {
  const out: string[][] = [];
  for (const line of proseLines(text)) {
    for (const m of line.matchAll(/(?:^|\s)@([^\s@]+)/g)) {
      const raw = m[1]!;
      const trimmed = raw.replace(TRAILING, '');
      const candidates = trimmed !== '' && trimmed !== raw ? [raw, trimmed] : [raw];
      out.push(candidates);
    }
  }
  return out;
}

/** Backslash escapes of ASCII punctuation, removed (CommonMark). */
function unescape(s: string): string {
  return s.replace(/\\([!-/:-@[-`{-~])/g, '$1');
}

/** Whether a character ends a bare link destination: whitespace or a control character. */
function isSpaceOrControl(ch: string): boolean {
  return ch.charCodeAt(0) <= 0x20 || /\s/.test(ch);
}

/**
 * Lookup tables over one line, so each link candidate is decided in constant time and a line is
 * scanned once, however many `](` or unclosed openers it holds (spec: every reader is linear).
 */
export class LineIndex {
  readonly line: string;
  /** A character is escaped when an odd number of backslashes come right before it. */
  readonly escaped: Uint8Array;
  private readonly next = new Map<string, Int32Array>();
  /** Positions by parenthesis balance before them; with a cursor each, as queries only move right. */
  private balance: Int32Array | null = null;
  private byBalance = new Map<number, { list: number[]; cursor: number }>();

  constructor(line: string) {
    this.line = line;
    this.escaped = new Uint8Array(line.length);
    let slashes = 0;
    for (let i = 0; i < line.length; i++) {
      if (slashes % 2 === 1) this.escaped[i] = 1;
      slashes = line[i] === '\\' ? slashes + 1 : 0;
    }
  }

  /** A character that is not escaped. */
  is(i: number, ch: string): boolean {
    return this.line[i] === ch && this.escaped[i] === 0;
  }

  /** The first index at or after `from` whose character passes `test`, or the line length. */
  private nextWhere(key: string, from: number, test: (i: number) => boolean): number {
    let table = this.next.get(key);
    if (!table) {
      table = new Int32Array(this.line.length + 1);
      table[this.line.length] = this.line.length;
      for (let i = this.line.length - 1; i >= 0; i--) table[i] = test(i) ? i : table[i + 1]!;
      this.next.set(key, table);
    }
    return from >= this.line.length ? this.line.length : table[from]!;
  }

  /** The first unescaped character from `chars` at or after `from`, or the line length. */
  nextOf(chars: string, from: number): number {
    return this.nextWhere(
      `u${chars}`,
      from,
      (i) => this.escaped[i] === 0 && chars.includes(this.line[i]!),
    );
  }

  /** The first whitespace or control character at or after `from`, or the line length. */
  nextSpace(from: number): number {
    return this.nextWhere('space', from, (i) => isSpaceOrControl(this.line[i]!));
  }

  /** The first character that is not a space or tab at or after `from`, or the line length. */
  nextNonBlank(from: number): number {
    return this.nextWhere('blank', from, (i) => this.line[i] !== ' ' && this.line[i] !== '\t');
  }

  /** Parenthesis balance before each index; unescaped `(` and `)` count. */
  private balances(): Int32Array {
    if (!this.balance) {
      const b = new Int32Array(this.line.length + 1);
      for (let i = 0; i < this.line.length; i++) {
        b[i + 1] = b[i]! + (this.is(i, '(') ? 1 : this.is(i, ')') ? -1 : 0);
        const slot = this.byBalance.get(b[i + 1]!);
        if (slot) slot.list.push(i + 1);
        else this.byBalance.set(b[i + 1]!, { list: [i + 1], cursor: 0 });
      }
      this.balance = b;
    }
    return this.balance;
  }

  /** Parenthesis balance before `i`. */
  balanceAt(i: number): number {
    return this.balances()[i]!;
  }

  /**
   * The first unescaped `)` after `start` that closes no `(` opened from `start` on, or the line
   * length. Queries must not move left.
   */
  closingParen(start: number): number {
    // That `)` sits right before the first index where the balance drops below its value at `start`.
    const slot = this.byBalance.get(this.balances()[start]! - 1);
    if (!slot) return this.line.length;
    while (slot.cursor < slot.list.length && slot.list[slot.cursor]! <= start) slot.cursor++;
    return slot.cursor < slot.list.length ? slot.list[slot.cursor]! - 1 : this.line.length;
  }
}

/**
 * A link destination starting at `start` (CommonMark): `<...>` (spaces allowed) or a run of
 * non-space characters with balanced parentheses. Returns it and the index after it, or null.
 */
function parseDestination(ix: LineIndex, start: number): { dest: string; end: number } | null {
  const s = ix.line;
  if (s[start] === '<') {
    const close = ix.nextOf('<>', start + 1);
    if (s[close] !== '>') return null;
    return { dest: unescape(s.slice(start + 1, close)), end: close + 1 };
  }
  const space = ix.nextSpace(start);
  const paren = ix.closingParen(start);
  let end: number;
  if (paren < space) end = paren;
  else if (ix.balanceAt(space) === ix.balanceAt(start)) end = space;
  else return null; // unbalanced parentheses
  if (end === start) return null;
  return { dest: unescape(s.slice(start, end)), end };
}

/** The index after an optional link title and spaces starting at `start`, or -1 when malformed. */
function skipTitle(ix: LineIndex, start: number): number {
  const i = ix.nextNonBlank(start);
  const q = ix.line[i];
  if (i === start || (q !== '"' && q !== "'" && q !== '(')) return i;
  const close = ix.nextOf(q === '(' ? ')' : q, i + 1);
  if (close >= ix.line.length) return -1;
  return ix.nextNonBlank(close + 1);
}

/**
 * The inline link whose `(` is at `open`: its destination and the index of its closing `)`,
 * or null when it is not a link.
 */
export function inlineLink(ix: LineIndex, open: number): { dest: string; close: number } | null {
  const i = ix.nextNonBlank(open + 1);
  if (ix.line[i] === ')') return null;
  const d = parseDestination(ix, i);
  if (!d) return null;
  const end = skipTitle(ix, d.end);
  return end !== -1 && ix.line[end] === ')' ? { dest: d.dest, close: end } : null;
}

/** A link label, normalized for matching (CommonMark): trimmed, inner spaces collapsed, case folded. */
function normalizeLabel(label: string): string {
  return label.trim().replace(/\s+/g, ' ').toLowerCase();
}

const DEFINITION = /^ {0,3}\[((?:\\.|[^\\[\]])+)\]:[ \t]*/;

/** `[label]: destination "title"` on one line, or null. */
export function parseDefinition(content: string): { label: string; dest: string } | null {
  const m = DEFINITION.exec(content);
  // `[^x]:` is a footnote (GFM), not a link definition.
  if (!m || normalizeLabel(m[1]!) === '' || m[1]!.startsWith('^')) return null;
  const ix = new LineIndex(content);
  const d = parseDestination(ix, m[0].length);
  if (!d) return null;
  const end = skipTitle(ix, d.end);
  if (end === -1 || content.slice(end).trim() !== '') return null;
  return { label: normalizeLabel(m[1]!), dest: d.dest };
}

/** A link target kept when it is a relative `.md` file: no `#anchor` or `?query`, decoded. */
function markdownTarget(dest: string): string | null {
  let target = dest.split('#')[0]!.split('?')[0]!;
  if (target === '' || /^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith('/')) return null;
  try {
    target = decodeURIComponent(target);
  } catch {
    // keep it as written
  }
  return /\.md$/i.test(target) ? target : null;
}

/**
 * The repo path of a Cursor `mdc:` link destination (`mdc:ai/references/repo.md`), read from the
 * report root (spec §3): no `#anchor` or `?query`, decoded, normalized. Null for any other
 * destination, an empty or absolute path, or one that leaves the root.
 */
export function mdcTarget(dest: string): string | null {
  if (!/^mdc:/i.test(dest)) return null;
  let target = dest.slice(4).split('#')[0]!.split('?')[0]!;
  try {
    target = decodeURIComponent(target);
  } catch {
    // keep it as written
  }
  if (target === '' || target.startsWith('/') || target.startsWith('\\')) return null;
  const path = posix.normalize(target).replace(/\/$/, '');
  return path === '.' || path === '..' || path.startsWith('../') ? null : path;
}

/**
 * Targets of markdown links that point at a relative `.md` file, without any `#anchor`.
 * Inline links (`[t](dest)`, `<dest>` with spaces, balanced parentheses), images (`![t](dest)`)
 * and reference links (`[t][ref]`, `[t][]`, `[t]`) resolved against `[ref]: dest` definitions,
 * labels matched without case. URLs (`scheme:`), protocol-relative and absolute paths are left
 * out. A link needs an unescaped `[` that the `]` closes; brackets nest in link text.
 */
export function findMarkdownLinks(text: string): string[] {
  return markdownLinkTargets(text).relative;
}

/**
 * The link targets of `findMarkdownLinks` (`relative`), and the `.md` repo paths of Cursor
 * `mdc:` links (`mdc`, root-relative, see `mdcTarget`), from one read of the text.
 */
export function markdownLinkTargets(text: string): { relative: string[]; mdc: string[] } {
  const lines = proseLines(text);
  const definitions = new Map<string, string>();
  const isDefinition = lines.map((line) => {
    const def = parseDefinition(line.slice(quotePrefix(line).length));
    if (def && !definitions.has(def.label)) definitions.set(def.label, def.dest);
    return def !== null;
  });

  const relative: string[] = [];
  const mdc: string[] = [];
  lines.forEach((line, n) => {
    if (isDefinition[n] || !line.includes(']')) return;
    for (const dest of lineLinks(line, definitions)) {
      const target = markdownTarget(dest);
      if (target !== null) relative.push(target);
      const repoPath = mdcTarget(dest);
      if (repoPath !== null && /\.md$/i.test(repoPath)) mdc.push(repoPath);
    }
  });
  return { relative, mdc };
}

/**
 * Destinations of the valid inline links and images on one line (`[t](dest)`, `![t](dest)`), in
 * order, unescaped. Same reader as `findMarkdownLinks`: an escaped `\[` or a missing `)` forms
 * no link. Reference links are not resolved.
 */
export function inlineLinkDestinations(line: string): string[] {
  return lineLinks(line, new Map());
}

/** A label, or null when it holds an unescaped bracket (CommonMark labels cannot). */
function referenceLabel(ix: LineIndex, from: number, to: number): string | null {
  return ix.nextOf('[]', from) < to ? null : normalizeLabel(ix.line.slice(from, to));
}

/**
 * Link destinations on one line, in order, in one left-to-right pass. Openers (`[`, `![`) are
 * kept on a stack; a `]` closes the latest one. A link cannot contain a link (CommonMark): once
 * one forms, `[` openers before it are inactive. Images can, so `![` openers stay active.
 */
export function lineLinks(line: string, definitions: ReadonlyMap<string, string>): string[] {
  const ix = new LineIndex(line);
  const out: string[] = [];
  const openers: { at: number; image: boolean }[] = [];
  let inactiveBefore = -1;
  for (let i = ix.nextOf('[]', 0); i < line.length; i = ix.nextOf('[]', i + 1)) {
    if (line[i] === '[') {
      openers.push({ at: i, image: i > 0 && ix.is(i - 1, '!') });
      continue;
    }
    const opener = openers.pop();
    if (!opener || (!opener.image && opener.at < inactiveBefore)) continue;
    const formed = (dest: string) => {
      out.push(dest);
      if (!opener.image) inactiveBefore = opener.at;
    };
    if (line[i + 1] === '(') {
      const link = inlineLink(ix, i + 1);
      if (link) {
        formed(link.dest);
        i = link.close;
        continue;
      }
    }
    // Reference links: full `[text][label]`, collapsed `[text][]`, shortcut `[text]`.
    let label: string | null = null;
    if (line[i + 1] === '[' && ix.is(i + 1, '[')) {
      const close = ix.nextOf('[]', i + 2);
      if (line[close] === ']') {
        label =
          close === i + 2
            ? referenceLabel(ix, opener.at + 1, i)
            : normalizeLabel(line.slice(i + 2, close));
        i = close;
      }
    } else if (line[i + 1] !== '(') label = referenceLabel(ix, opener.at + 1, i);
    const dest = label ? definitions.get(label) : undefined;
    if (dest !== undefined) formed(dest);
  }
  return out;
}
