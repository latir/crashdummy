/**
 * References one agent file makes to another (spec §3, "Followed references"): `@path` imports
 * and relative markdown links. Both are ignored inside code spans and fenced code blocks.
 */

/**
 * The text of a markdown file with fenced code blocks and inline code spans blanked out, so
 * references inside code are not seen. One entry per line: line numbers are kept.
 */
export function proseLines(text: string): string[] {
  const out: string[] = [];
  // Consecutive prose lines: a code span may cross line breaks inside one, never out of it.
  let paragraph: string[] = [];
  const flush = () => {
    if (paragraph.length > 0) out.push(...maskCodeSpans(paragraph.join('\n')).split('\n'));
    paragraph = [];
  };
  let fence: { char: string; length: number } | null = null;
  for (const line of text.split(/\r?\n/)) {
    if (fence) {
      const close = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(line)?.[1];
      if (close && close[0] === fence.char && close.length >= fence.length) fence = null;
      out.push('');
      continue;
    }
    const open = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (open) {
      flush();
      fence = { char: open[0]!, length: open.length };
      out.push('');
      continue;
    }
    if (line.trim() === '') {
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
 * ends at the next run of exactly the same length; a run with no match is literal text.
 */
function maskCodeSpans(text: string): string {
  const runs = [...text.matchAll(/`+/g)].map((m) => ({ at: m.index, length: m[0].length }));
  let out = '';
  let pos = 0;
  for (let i = 0; i < runs.length; i++) {
    const open = runs[i]!;
    const j = runs.findIndex((r, k) => k > i && r.length === open.length);
    if (j === -1) continue;
    const end = runs[j]!.at + open.length;
    out += text.slice(pos, open.at) + text.slice(open.at, end).replace(/[^\n]/g, ' ');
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

/**
 * Targets of markdown links that point at a relative `.md` file, without any `#anchor`.
 * URLs (`scheme:`), protocol-relative and absolute paths are left out.
 */
export function findMarkdownLinks(text: string): string[] {
  const out: string[] = [];
  for (const line of proseLines(text)) {
    for (const m of line.matchAll(/\]\(\s*<?([^)\s>]+)>?(?:\s+["'(][^)]*)?\)/g)) {
      let target = m[1]!.split('#')[0]!.split('?')[0]!;
      if (target === '' || /^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith('/')) continue;
      try {
        target = decodeURIComponent(target);
      } catch {
        // keep it as written
      }
      if (/\.md$/i.test(target)) out.push(target);
    }
  }
  return out;
}
