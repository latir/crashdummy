/**
 * Where stale references are looked for, with 1-based line numbers: inline code spans, the lines
 * of fenced code blocks, and markdown link destinations. Built on the readers in
 * `references.ts`, so the supported subset (spec §3) is the same: no second parser.
 */
import { lineLinks, parseDefinition, proseLines, quotePrefix } from '../references.js';

export interface LineText {
  /** 1-based line. */
  line: number;
  text: string;
}

export interface CodeSpan extends LineText {
  /** 0-based offset of the span's opening backticks in its line. */
  column: number;
}

export interface FenceLine extends LineText {
  /**
   * The fence's info string, lower case, first word only, cut at a `{` attribute block unless it
   * starts with one (`bash{1}` is `bash`, `{.js}` stays `{.js}`); '' when there is none.
   */
  info: string;
  /** Which fence of the file the line belongs to, counted from 0. */
  fence: number;
}

/** The source lines and the same lines with fences and code spans masked (`proseLines`). */
function linesOf(text: string): { orig: string[]; masked: readonly string[] } {
  return { orig: text.split(/\r?\n/), masked: proseLines(text) };
}

/**
 * Inline code spans that open and close on the same line, their content trimmed. Spans are
 * found where `proseLines` masked a backtick run: the first run opens a span and the next masked
 * run of the same length closes it. Spans across line breaks are left out (ambiguous).
 */
export function codeSpans(text: string): CodeSpan[] {
  const { orig, masked } = linesOf(text);
  const out: CodeSpan[] = [];
  let open: { length: number; line: number; at: number; start: number } | null = null;
  orig.forEach((line, n) => {
    const mask = masked[n] ?? '';
    if (mask.length !== line.length || line.trim() === '') {
      open = null; // a fence line or a blank line: no span crosses it
      return;
    }
    for (let i = 0; i < line.length; i++) {
      if (line[i] !== '`' || mask[i] !== ' ') continue;
      let j = i;
      while (j < line.length && line[j] === '`' && mask[j] === ' ') j++;
      const length = j - i;
      if (open === null) open = { length, line: n, at: i, start: j };
      else if (open.length === length) {
        if (open.line === n) {
          const text = line.slice(open.start, i).trim();
          out.push({ line: n + 1, text, column: open.at });
        }
        open = null;
      }
      i = j - 1;
    }
  });
  return out;
}

/**
 * The content lines of fenced code blocks, blockquote markers removed, with the info string.
 * Fences open and close exactly as in `proseLines`: a fence opened inside a blockquote also ends
 * where the quote depth drops below the opener's.
 */
export function fencedLines(text: string): FenceLine[] {
  const out: FenceLine[] = [];
  let fence: { char: string; length: number; info: string; depth: number } | null = null;
  let count = -1;
  text.split(/\r?\n/).forEach((line, n) => {
    const quote = quotePrefix(line);
    const content = line.slice(quote.length);
    if (fence && quote.depth >= fence.depth) {
      const close = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(content)?.[1];
      if (close && close[0] === fence.char && close.length >= fence.length) fence = null;
      else if (content.trim() !== '') {
        out.push({ line: n + 1, text: content, info: fence.info, fence: count });
      }
      return;
    }
    fence = null; // a blockquoted fence ends with its blockquote
    const m = /^ {0,3}(`{3,}|~{3,})\s*([^\s`]*)/.exec(content);
    if (m) {
      // `bash{1,3}` is bash with an attribute block; `{.js}` is an attribute block alone and
      // stays as written, so it is never mistaken for a fence without an info string.
      const word = m[2]!;
      fence = {
        char: m[1]![0]!,
        length: m[1]!.length,
        info: (word.startsWith('{') ? word : word.split('{')[0]!).toLowerCase(),
        depth: quote.depth,
      };
      count++;
    }
  });
  return out;
}

/** Stands in for a reference link's destination, so `lineLinks` forms it but it is not reported. */
const REFERENCE = '\0';

/**
 * Destinations of inline and image links on the line of the link, and of link reference
 * definitions (`[label]: dest`) on the definition's line, as written (escapes removed). A
 * reference link (`[t][label]`) is reported once, at its definition, whether used or not; only
 * the first definition of a label counts (CommonMark), later ones are inert.
 */
export function linkDestinations(text: string): LineText[] {
  const lines = proseLines(text);
  const labels = new Map<string, string>();
  const out: LineText[] = [];
  const isDefinition = lines.map((line, n) => {
    const def = parseDefinition(line.slice(quotePrefix(line).length));
    if (def && !labels.has(def.label)) {
      labels.set(def.label, REFERENCE);
      out.push({ line: n + 1, text: def.dest });
    }
    return def !== null;
  });
  lines.forEach((line, n) => {
    if (isDefinition[n] || !line.includes(']')) return;
    for (const dest of lineLinks(line, labels)) {
      if (dest !== REFERENCE) out.push({ line: n + 1, text: dest });
    }
  });
  return out.sort((x, y) => x.line - y.line);
}
