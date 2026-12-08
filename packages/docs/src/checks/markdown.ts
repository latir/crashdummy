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

export interface FenceLine extends LineText {
  /** The fence's info string, lower case, first word only; '' when there is none. */
  info: string;
  /** Which fence of the file the line belongs to, counted from 0. */
  fence: number;
}

/** The source lines and the same lines with fences and code spans masked (`proseLines`). */
function linesOf(text: string): { orig: string[]; masked: string[] } {
  return { orig: text.split(/\r?\n/), masked: proseLines(text) };
}

/** A fence opener, closer or content line: `proseLines` blanks those to ''. */
function isFenceLine(orig: string, masked: string): boolean {
  return masked === '' && orig.trim() !== '';
}

/**
 * Inline code spans that open and close on the same line, their content trimmed. Spans are
 * found where `proseLines` masked a backtick run: the first run opens a span and the next masked
 * run of the same length closes it. Spans across line breaks are left out (ambiguous).
 */
export function codeSpans(text: string): LineText[] {
  const { orig, masked } = linesOf(text);
  const out: LineText[] = [];
  let open: { length: number; line: number; start: number } | null = null;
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
      if (open === null) open = { length, line: n, start: j };
      else if (open.length === length) {
        if (open.line === n) out.push({ line: n + 1, text: line.slice(open.start, i).trim() });
        open = null;
      }
      i = j - 1;
    }
  });
  return out;
}

/** The content lines of fenced code blocks, blockquote markers removed, with the info string. */
export function fencedLines(text: string): FenceLine[] {
  const { orig, masked } = linesOf(text);
  const out: FenceLine[] = [];
  let fence: { char: string; length: number; info: string } | null = null;
  let count = -1;
  orig.forEach((line, n) => {
    const mask = masked[n] ?? '';
    if (line.trim() === '') return; // blank: neither opens nor closes
    if (!isFenceLine(line, mask)) {
      fence = null;
      return;
    }
    const content = line.slice(quotePrefix(line).length);
    if (fence === null) {
      const m = /^ {0,3}(`{3,}|~{3,})\s*([^\s`{]*)/.exec(content);
      if (m) {
        fence = { char: m[1]![0]!, length: m[1]!.length, info: m[2]!.toLowerCase() };
        count++;
      }
      return;
    }
    const close = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(content)?.[1];
    if (close && close[0] === fence.char && close.length >= fence.length) {
      fence = null;
      return;
    }
    out.push({ line: n + 1, text: content, info: fence.info, fence: count });
  });
  return out;
}

/**
 * Destinations of inline, image and reference links, as written (escapes removed), with the
 * line of the link. Definition lines themselves are not links.
 */
export function linkDestinations(text: string): LineText[] {
  const lines = proseLines(text);
  const definitions = new Map<string, string>();
  const isDefinition = lines.map((line) => {
    const def = parseDefinition(line.slice(quotePrefix(line).length));
    if (def && !definitions.has(def.label)) definitions.set(def.label, def.dest);
    return def !== null;
  });
  const out: LineText[] = [];
  lines.forEach((line, n) => {
    if (isDefinition[n] || !line.includes(']')) return;
    for (const dest of lineLinks(line, definitions)) out.push({ line: n + 1, text: dest });
  });
  return out;
}
