/**
 * References one agent file makes to another (spec §3, "Followed references"): `@path` imports
 * and relative markdown links. Both are ignored inside code spans and fenced code blocks.
 */

/**
 * The text of a markdown file with fenced code blocks and inline code spans blanked out, line
 * by line, so references inside code are not seen.
 */
export function proseLines(text: string): string[] {
  const out: string[] = [];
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
      fence = { char: open[0]!, length: open.length };
      out.push('');
      continue;
    }
    // A code span: a run of backticks up to the next run of the same length.
    out.push(line.replace(/(`+)(?:.*?[^`])?\1(?!`)/g, (m) => ' '.repeat(m.length)));
  }
  return out;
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
