/**
 * References one agent file makes to another (spec §3, "Followed references"): `@path` imports
 * and relative markdown links. Both are ignored inside code spans and fenced code blocks.
 */

/** Blockquote markers at the start of a line (`> `, nested `> > `): their count and length. */
function quotePrefix(line: string): { depth: number; length: number } {
  const m = /^(?: {0,3}> ?)*/.exec(line)![0];
  return { depth: (m.match(/>/g) ?? []).length, length: m.length };
}

/**
 * The text of a markdown file with fenced code blocks and inline code spans blanked out, so
 * references inside code are not seen. One entry per line: line numbers are kept. Fences inside
 * blockquotes count too; such a fence also ends where its blockquote ends.
 */
export function proseLines(text: string): string[] {
  const out: string[] = [];
  // Consecutive prose lines: a code span may cross line breaks inside one, never out of it.
  let paragraph: string[] = [];
  const flush = () => {
    if (paragraph.length > 0) out.push(...maskCodeSpans(paragraph.join('\n')).split('\n'));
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
function maskCodeSpans(text: string): string {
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
    out += text.slice(pos, at) + text.slice(at, end).replace(/[^\n]/g, ' ');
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

/**
 * A link destination starting at `start` (CommonMark): `<...>` (spaces allowed) or a run of
 * non-space characters with balanced parentheses. Returns it and the index after it, or null.
 */
function parseDestination(s: string, start: number): { dest: string; end: number } | null {
  if (s[start] === '<') {
    for (let i = start + 1; i < s.length; i++) {
      const ch = s[i]!;
      if (ch === '\\') i++;
      else if (ch === '<') return null;
      else if (ch === '>') return { dest: unescape(s.slice(start + 1, i)), end: i + 1 };
    }
    return null;
  }
  let depth = 0;
  let i = start;
  for (; i < s.length; i++) {
    const ch = s[i]!;
    if (ch === '\\') i++;
    else if (ch.charCodeAt(0) <= 0x20 || /\s/.test(ch))
      break; // spaces and control characters
    else if (ch === '(') depth++;
    else if (ch === ')') {
      if (depth === 0) break;
      depth--;
    }
  }
  if (depth !== 0 || i === start) return null;
  return { dest: unescape(s.slice(start, Math.min(i, s.length))), end: i };
}

/** The index after an optional link title and spaces starting at `start`, or -1 when malformed. */
function skipTitle(s: string, start: number): number {
  let i = start;
  while (s[i] === ' ' || s[i] === '\t') i++;
  const q = s[i];
  if (i === start || (q !== '"' && q !== "'" && q !== '(')) return i;
  const close = q === '(' ? ')' : q;
  for (i++; i < s.length; i++) {
    if (s[i] === '\\') i++;
    else if (s[i] === close) break;
  }
  if (i >= s.length) return -1;
  i++;
  while (s[i] === ' ' || s[i] === '\t') i++;
  return i;
}

/** The destination of an inline link whose `(` is at `open`, or null when it is not a link. */
function inlineDestination(line: string, open: number): string | null {
  let i = open + 1;
  while (line[i] === ' ' || line[i] === '\t') i++;
  if (line[i] === ')') return null;
  const d = parseDestination(line, i);
  if (!d) return null;
  const end = skipTitle(line, d.end);
  return end !== -1 && line[end] === ')' ? d.dest : null;
}

/** A link label, normalized for matching (CommonMark): trimmed, inner spaces collapsed, case folded. */
function normalizeLabel(label: string): string {
  return label.trim().replace(/\s+/g, ' ').toLowerCase();
}

const DEFINITION = /^ {0,3}\[((?:\\.|[^\\[\]])+)\]:[ \t]*/;

/** `[label]: destination "title"` on one line, or null. */
function parseDefinition(content: string): { label: string; dest: string } | null {
  const m = DEFINITION.exec(content);
  // `[^x]:` is a footnote (GFM), not a link definition.
  if (!m || normalizeLabel(m[1]!) === '' || m[1]!.startsWith('^')) return null;
  const d = parseDestination(content, m[0].length);
  if (!d) return null;
  const end = skipTitle(content, d.end);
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
 * Targets of markdown links that point at a relative `.md` file, without any `#anchor`.
 * Inline links (`[t](dest)`, `<dest>` with spaces, balanced parentheses) and reference links
 * (`[t][ref]`, `[t][]`, `[t]`) resolved against `[ref]: dest` definitions, labels matched
 * without case. URLs (`scheme:`), protocol-relative and absolute paths are left out.
 */
export function findMarkdownLinks(text: string): string[] {
  const lines = proseLines(text);
  const definitions = new Map<string, string>();
  const isDefinition = lines.map((line) => {
    const def = parseDefinition(line.slice(quotePrefix(line).length));
    if (def && !definitions.has(def.label)) definitions.set(def.label, def.dest);
    return def !== null;
  });

  const out: string[] = [];
  lines.forEach((line, n) => {
    if (isDefinition[n]) return;
    const found: { at: number; dest: string }[] = [];
    for (const m of line.matchAll(/\]\(/g)) {
      const dest = inlineDestination(line, m.index + 1);
      if (dest !== null) found.push({ at: m.index, dest });
    }
    // Reference links: `[text]` not followed by `(`, then an optional `[label]`.
    for (const m of line.matchAll(/\[((?:\\.|[^\\[\]])*)\](?:\[((?:\\.|[^\\[\]])*)\])?/g)) {
      const end = m.index + m[0].length;
      if ((m[2] === undefined && line[end] === '(') || line[m.index - 1] === '\\') continue;
      const label = normalizeLabel(m[2] || m[1]!);
      const dest = label === '' ? undefined : definitions.get(label);
      if (dest !== undefined) found.push({ at: m.index, dest });
    }
    found.sort((a, b) => a.at - b.at);
    for (const { dest } of found) {
      const target = markdownTarget(dest);
      if (target !== null) out.push(target);
    }
  });
  return out;
}
