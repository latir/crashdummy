/**
 * Text functions for the duplication check (spec §7): split an agent file into units, normalize
 * them, and turn each into sentences of content words. Pure and linear in input size.
 */
import { LineIndex, inlineLink, quotePrefix } from '../references.js';
import { COMMON_WORDS } from './common-words.js';

/** One comparable unit of a file: a markdown section, or a paragraph in a file with no heading. */
export interface Unit {
  /** 1-based first line: the heading, or the first line of a section or paragraph without one. */
  line: number;
  /** 1-based last non-blank line. */
  endLine: number;
  /** The heading text without `#` markers, when the unit starts with one. */
  heading?: string;
  /**
   * Prose lines of the body (no heading, no fenced code), joined with `\n`. Paragraphs inside
   * the unit (split by blank lines or fenced code) stay separated by one blank line.
   */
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

/**
 * Classify each line after the frontmatter: prose, blank, fenced code (fence lines too) or
 * heading. Fences inside blockquotes count, as in `proseLines()` (spec §3): such a fence also
 * ends where its blockquote ends.
 */
function classify(text: string): Line[] {
  const lines = linesOf(text);
  const out: Line[] = [];
  let fence: { char: string; length: number; depth: number } | null = null;
  for (let i = frontmatterLines(lines); i < lines.length; i++) {
    const t = lines[i]!;
    const n = i + 1;
    const quote = quotePrefix(t);
    const content = t.slice(quote.length);
    if (fence && quote.depth >= fence.depth) {
      const close = FENCE_CLOSE.exec(content)?.[1];
      if (close && close[0] === fence.char && close.length >= fence.length) fence = null;
      out.push({ n, text: t, kind: 'fence' });
      continue;
    }
    fence = null;
    const open = FENCE_OPEN.exec(content)?.[1];
    if (open) {
      fence = { char: open[0]!, length: open.length, depth: quote.depth };
      out.push({ n, text: t, kind: 'fence' });
    } else if (HEADING.test(t)) out.push({ n, text: t, kind: 'heading' });
    else out.push({ n, text: t, kind: content.trim() === '' ? 'blank' : 'prose' });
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
    while (current && current.prose.at(-1) === '') current.prose.pop();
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
    if (!hasHeading && l.kind !== 'prose') {
      flush();
      continue;
    }
    if (l.kind === 'blank' && !current) continue;
    current ??= { line: l.n, endLine: l.n, prose: [] };
    if (l.kind === 'prose') {
      current.endLine = l.n;
      current.prose.push(l.text);
      continue;
    }
    if (l.kind === 'fence') current.endLine = l.n;
    // A blank line or fenced code ends a paragraph: keep one blank separator.
    if (current.prose.length > 0 && current.prose.at(-1) !== '') current.prose.push('');
  }
  flush();
  return units;
}

/** Function words dropped before comparing: they carry no rule. Negations are not here. */
const STOPWORDS: ReadonlySet<string> = new Set(
  (
    'a an the and or but if then else of to in on at by for with from as is are was were be been ' +
    'being am it its this that these those you your yours we our us they their them he she his her ' +
    'i me my do does did doing done so than too very can will just into onto over under ' +
    'about up out each any all also only own same such there here when where which who whom whose ' +
    'what why how should would could may might must shall has have had having e g ie eg etc ' +
    "instead it's that's there's let's"
  ).split(' '),
);

/** The token every negation becomes (spec §7). No word can produce it. */
export const NEG = '¬';

const NEGATORS: ReadonlySet<string> = new Set(
  (
    'not no never nor neither none nothing nobody cannot dont doesnt didnt isnt arent wasnt ' +
    'werent shouldnt mustnt wouldnt couldnt hasnt havent hadnt'
  ).split(' '),
);

/** A negation word: `not`, `never`, any `-n't` form, `avoid`, `forbid`, ... (spec §7). */
export function isNegation(word: string): boolean {
  return (
    NEGATORS.has(word) ||
    word.endsWith("n't") ||
    /^(?:avoid|forbid|forbad|prohibit|disallow)/.test(word)
  );
}

/** Prefix of a token that came from a code span: literal, never stemmed, always distinctive. */
export const CODE_TOKEN = '`';
const CODE_MARK = '\uE000';
/**
 * Prefix of a code-span signature token: the whole span, operators and word order kept, so
 * `check(age >= 18)` and `check(age <= 18)` never match. Only for spans that are more than one
 * word. In the normalized text the span is encoded in letters and digits (each code point in
 * base 35, joined by `z`), so sentence splitting and markup removal leave it whole.
 */
export const CODE_SIGNATURE = '`=';
const SIG_MARK = '\uE001';

function encodeSignature(code: string): string {
  return SIG_MARK + [...code].map((ch) => ch.codePointAt(0)!.toString(35)).join('z');
}

function decodeSignature(encoded: string): string {
  let out = '';
  for (const n of encoded.slice(1).split('z')) out += String.fromCodePoint(parseInt(n, 35));
  return out;
}

/**
 * A light English suffix stemmer, so reworded rules meet: `tests`/`test`, `failing`/`fail`,
 * `committing`/`commit`, `applies`/`applied`/`apply`, `used`/`using`/`use`, `notes`/`noting`/
 * `note`. Never a dictionary: other languages pass through almost unchanged, which only lowers
 * recall.
 */
export function stem(word: string): string {
  let w = word;
  if (w.length > 4 && /ie[sd]$/.test(w)) return `${w.slice(0, -3)}y`;
  if (w.length > 3 && w.endsWith('s') && !/(ss|us|is)$/.test(w)) w = w.slice(0, -1);
  const suffix = /(ing|ed)$/.exec(w)?.[1];
  if (suffix) {
    const base = w.slice(0, -suffix.length);
    if (base.length >= 3 && !base.endsWith('e')) {
      w = base;
      // A doubled final consonant goes (`committ`); a short consonant-vowel-consonant stem
      // gets its `e` back (`not` → `note`, `nam` → `name`), but never after w, x or y (`fix`).
      if (/([^aeiouls])\1$/.test(w)) w = w.slice(0, -1);
      else if (/^[^aeiouy]*[aeiouy][^aeiouwxy]$/.test(w)) w += 'e';
    } else if (/^[aeiou][^aeiouwxy]$/.test(base)) w = `${base}e`; // `us` → `use`
  }
  if (w.length > 4 && w.endsWith('e')) w = w.slice(0, -1);
  return w;
}

let commonStems: ReadonlySet<string> | undefined;

/**
 * A distinctive token (spec §7): a code-span token, the negation token, or a content word that
 * is not a common word (a tool, package or product name, an acronym, a number). Two sentences
 * never match when either has a distinctive token the other lacks.
 */
export function isDistinctive(token: string): boolean {
  if (token === NEG || token.startsWith(CODE_TOKEN)) return true;
  commonStems ??= new Set(COMMON_WORDS.split(/\s+/).filter(Boolean).map(stem));
  return !commonStems.has(token);
}

/**
 * The content words of a piece of normalized text, in order (repeats kept): stemmed prose
 * words, negations as {@link NEG}, and code-span words as literal {@link CODE_TOKEN} tokens.
 */
export function contentWords(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/\uE001[0-9a-z]+|\uE000?[\p{L}\p{N}]+(?:'[\p{L}\p{N}]+)*/gu)) {
    const w = m[0];
    let token = tokens.get(w);
    if (token === undefined) {
      if (w.startsWith(SIG_MARK)) token = CODE_SIGNATURE + decodeSignature(w);
      else if (w.startsWith(CODE_MARK)) token = CODE_TOKEN + w.slice(1);
      else if (isNegation(w)) token = NEG;
      else token = w.length >= 2 && !STOPWORDS.has(w) ? stem(w) : '';
      tokens.set(w, token);
    }
    if (token !== '') out.push(token);
  }
  return out;
}

/** The token of each word seen so far ('' for a dropped word): words repeat, stemming costs. */
const tokens = new Map<string, string>();

/** `next[i]`: the first index `j >= i` with `line[j] === ch`, or -1. */
function nextOf(line: string, ch: string): Int32Array {
  const next = new Int32Array(line.length + 1).fill(-1);
  for (let i = line.length - 1; i >= 0; i--) next[i] = line[i] === ch ? i : next[i + 1]!;
  return next;
}

/**
 * One line's inline markup, in one left-to-right pass (linear: every jump moves forward):
 * code spans become their words marked as code; link and image destinations (`](...)`),
 * reference labels (`][...]`) and HTML tags are dropped; `!` before `[` goes.
 */
function inlineMarkup(line: string): string {
  if (!/[`\]<!]/.test(line)) return line;
  const ix = new LineIndex(line);
  const bracket = nextOf(line, ']');
  const angle = nextOf(line, '>');
  const runs = [...line.matchAll(/`+/g)].map((m) => ({ at: m.index, length: m[0].length }));
  const byLength = new Map<number, { list: number[]; cursor: number }>();
  runs.forEach((r, k) => {
    const slot = byLength.get(r.length);
    if (slot) slot.list.push(k);
    else byLength.set(r.length, { list: [k], cursor: 0 });
  });
  /** The first run after run `k` with exactly `length` backticks, or -1. */
  const closing = (k: number, length: number): number => {
    const slot = byLength.get(length)!;
    while (slot.cursor < slot.list.length && slot.list[slot.cursor]! <= k) slot.cursor++;
    return slot.cursor < slot.list.length ? slot.list[slot.cursor]! : -1;
  };

  let out = '';
  let run = 0;
  let i = 0;
  while (i < line.length) {
    const c = line[i]!;
    if (c === '`') {
      while (runs[run]!.at < i) run++;
      const { length } = runs[run]!;
      const close = closing(run, length);
      if (close === -1) {
        out += ' '.repeat(length);
        i += length;
        run++;
        continue;
      }
      const code = line.slice(i + length, runs[close]!.at);
      const signature = code.trim().replace(/\s+/g, ' ').toLowerCase();
      const sig = /^[\p{L}\p{N}]*$/u.test(signature) ? '' : ` ${encodeSignature(signature)}`;
      out += ` ${code.replace(/[\p{L}\p{N}]+/gu, (w) => CODE_MARK + w)}${sig} `;
      i = runs[close]!.at + length;
      run = close + 1;
      continue;
    }
    const after = line[i + 1];
    let end = -1;
    if (c === ']' && after === '(') {
      // A destination with balanced or escaped parentheses (as the reference reader parses
      // it); otherwise the first unescaped `)`, as before.
      end = inlineLink(ix, i + 1)?.close ?? ix.nextOf(')', i + 2);
      if (end >= line.length) end = -1;
    } else if (c === ']' && after === '[') end = bracket[i + 2] ?? -1;
    else if (c === '<' && after !== undefined && /[A-Za-z/!?]/.test(after)) end = angle[i + 1]!;
    else if (c === '!' && after === '[') end = i;
    if (end !== -1) {
      out += ' ';
      i = end + 1;
      continue;
    }
    out += c;
    i++;
  }
  return out;
}

/**
 * Markdown markup removed and case folded, line breaks kept (spec §7): link and image
 * destinations dropped (their text kept), link definitions and HTML tags dropped, code-span
 * words kept and marked as code, emphasis, blockquote and table markers dropped. A list item or
 * table row starts on a fresh line with a blank line before it, so it is its own sentence.
 */
export function normalize(prose: string): string {
  return prose
    .replace(/[‘’]/g, "'")
    .split('\n')
    .map((line) => {
      if (/^ {0,3}\[[^\]]+\]:\s*\S/.test(line)) return '';
      let l = inlineMarkup(line);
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
