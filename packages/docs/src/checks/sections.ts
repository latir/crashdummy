/**
 * Text functions for the duplication check (spec §7): split an agent file into units, normalize
 * them, and turn each into sentences of content words. Pure and linear in input size.
 */

/** One comparable unit of a file: a markdown section, or a paragraph in a file with no heading. */
export interface Unit {
  /** 1-based first line: the heading, or the first line of a section or paragraph without one. */
  line: number;
  /** 1-based last non-blank line. */
  endLine: number;
  /** The heading text without `#` markers, when the unit starts with one. */
  heading?: string;
  /** Prose lines of the body (no heading, no fenced code), joined with `\n`. */
  prose: string;
}

const HEADING = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/;
const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})/;
const FENCE_CLOSE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/;

/** Lines of `text` without their terminators (LF or CRLF). */
function linesOf(text: string): string[] {
  return (text.startsWith('﻿') ? text.slice(1) : text).split(/\r?\n/);
}

/** Number of lines the frontmatter block takes (both `---` lines included), or 0. */
function frontmatterLines(lines: readonly string[]): number {
  if (lines[0]?.trimEnd() !== '---') return 0;
  const end = lines.findIndex((line, i) => i > 0 && /^(---|\.\.\.)\s*$/.test(line));
  return end === -1 ? 0 : end + 1;
}

interface Line {
  /** 1-based. */
  n: number;
  text: string;
  kind: 'prose' | 'blank' | 'fence' | 'heading';
}

/** Classify each line after the frontmatter: prose, blank, fenced code (fence lines too) or heading. */
function classify(text: string): Line[] {
  const lines = linesOf(text);
  const out: Line[] = [];
  let fence: { char: string; length: number } | null = null;
  for (let i = frontmatterLines(lines); i < lines.length; i++) {
    const t = lines[i]!;
    const n = i + 1;
    if (fence) {
      const close = FENCE_CLOSE.exec(t)?.[1];
      if (close && close[0] === fence.char && close.length >= fence.length) fence = null;
      out.push({ n, text: t, kind: 'fence' });
      continue;
    }
    const open = FENCE_OPEN.exec(t)?.[1];
    if (open) {
      fence = { char: open[0]!, length: open.length };
      out.push({ n, text: t, kind: 'fence' });
    } else if (HEADING.test(t)) out.push({ n, text: t, kind: 'heading' });
    else out.push({ n, text: t, kind: t.trim() === '' ? 'blank' : 'prose' });
  }
  return out;
}

/**
 * The units of an agent file (spec §7). Frontmatter and fenced code are skipped. An ATX heading
 * starts a section that runs to the next heading; text before the first heading is a section
 * without one. A file with no heading at all is split into paragraphs. Units with no prose
 * (a heading alone, a fence alone) are left out.
 */
export function splitUnits(text: string): Unit[] {
  const lines = classify(text);
  const hasHeading = lines.some((l) => l.kind === 'heading');
  const units: Unit[] = [];
  let current: { line: number; endLine: number; heading?: string; prose: string[] } | null = null;
  const flush = () => {
    if (current && current.prose.length > 0) {
      const unit: Unit = {
        line: current.line,
        endLine: current.endLine,
        prose: current.prose.join('\n'),
      };
      if (current.heading !== undefined) unit.heading = current.heading;
      units.push(unit);
    }
    current = null;
  };
  for (const l of lines) {
    if (l.kind === 'heading') {
      flush();
      current = { line: l.n, endLine: l.n, heading: HEADING.exec(l.text)![2] ?? '', prose: [] };
      continue;
    }
    if (l.kind === 'blank') {
      if (!hasHeading) flush();
      continue;
    }
    if (l.kind === 'fence' && !hasHeading) {
      flush();
      continue;
    }
    current ??= { line: l.n, endLine: l.n, prose: [] };
    current.endLine = l.n;
    if (l.kind === 'prose') current.prose.push(l.text);
  }
  flush();
  return units;
}

/** Function words dropped before comparing: they carry no rule. */
const STOPWORDS: ReadonlySet<string> = new Set(
  (
    'a an the and or but if then else of to in on at by for with from as is are was were be been ' +
    'being am it its this that these those you your yours we our us they their them he she his her ' +
    'i me my do does did doing done not no nor so than too very can will just into onto over under ' +
    'about up out each any all also only own same such there here when where which who whom whose ' +
    'what why how should would could may might must shall has have had having e g ie eg etc ' +
    "don't doesn't isn't aren't can't won't it's that's there's let's"
  ).split(' '),
);

/**
 * A light English suffix stemmer, so reworded rules meet: `tests`/`test`, `failing`/`fail`,
 * `committing`/`commit`, `applies`/`applied`/`apply`. Never a dictionary: other languages pass
 * through almost unchanged, which only lowers recall.
 */
export function stem(word: string): string {
  let w = word;
  if (w.length > 4 && /ie[sd]$/.test(w)) return `${w.slice(0, -3)}y`;
  if (w.length > 3 && w.endsWith('s') && !/(ss|us|is)$/.test(w)) w = w.slice(0, -1);
  const suffix = /(ing|ed)$/.exec(w)?.[1];
  if (suffix && w.length > suffix.length + 2) {
    w = w.slice(0, -suffix.length);
    if (/([^aeiouls])\1$/.test(w)) w = w.slice(0, -1);
  }
  if (w.length > 3 && w.endsWith('e')) w = w.slice(0, -1);
  return w;
}

/** The content words of a piece of normalized text, stemmed, in order (repeats kept). */
export function contentWords(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/[\p{L}\p{N}]+(?:'[\p{L}\p{N}]+)*/gu)) {
    const w = m[0];
    if (w.length < 2 || STOPWORDS.has(w)) continue;
    out.push(stem(w));
  }
  return out;
}

/**
 * Markdown markup removed and case folded, line breaks kept (spec §7): link and image
 * destinations dropped (their text kept), link definitions and HTML tags dropped, code-span text
 * kept without backticks, emphasis, blockquote and table markers dropped. A list item or table
 * row starts on a fresh line with a blank line before it, so it is its own sentence.
 */
export function normalize(prose: string): string {
  return prose
    .replace(/[‘’]/g, "'")
    .split('\n')
    .map((line) => {
      if (/^ {0,3}\[[^\]]+\]:\s*\S/.test(line)) return '';
      let l = line
        .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
        .replace(/\[([^\]]*)\]\[[^\]]*\]/g, '$1')
        .replace(/<[^>\n]*>/g, ' ');
      const item = /^\s*(?:>\s*)*(?:[-+*]|\d{1,9}[.)])\s+/.exec(l);
      const row = /^\s*(?:>\s*)*\|/.test(l);
      l = l.replace(/^\s*(?:>\s*)+/, '');
      if (item) l = `\n${l.replace(/^\s*(?:[-+*]|\d{1,9}[.)])\s+/, '')}`;
      else if (row) l = `\n${l}`;
      return l.replace(/[`*_~#|>\\[\]]/g, ' ').toLowerCase();
    })
    .join('\n');
}

/**
 * Sentences of content words, each as a sorted set (spec §7). Sentences end at `. ! ? ; :`
 * followed by a space or the end, at blank lines, and before list items and table rows. Hard
 * line wraps inside a paragraph do not end a sentence. Sentences with no content word are
 * dropped.
 */
export function sentences(prose: string): string[][] {
  const out: string[][] = [];
  for (const block of normalize(prose).split(/\n[ \t]*\n/)) {
    for (const piece of block.split(/[.!?;:]+(?=\s|$)/)) {
      const words = [...new Set(contentWords(piece))].sort();
      if (words.length > 0) out.push(words);
    }
  }
  return out;
}
