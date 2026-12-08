import type { AgentFile, Finding } from '../report.js';
import type { Check, CheckContext } from './context.js';
import { sentences, splitUnits } from './sections.js';

/**
 * `duplicate/section` (spec §7): a section that says the same thing as a section in a different
 * agent file, allowing for rewording. Sections are compared as sets of sentences, each sentence a
 * set of content words. The values below are recorded in spec §7 with their reasons.
 */
export const RULE = 'duplicate/section';

/** Two sentences match when the Jaccard index of their word sets is at least this. */
export const SENTENCE_MATCH = 0.5;
/** Two sections are duplicates when the Jaccard index over their sentences is at least this. */
export const SECTION_THRESHOLD = 0.8;
/** Sections with fewer distinct content words are never compared: too little text to judge. */
export const MIN_SECTION_WORDS = 8;

export interface Section {
  /** Global index: sections are numbered in path, then line order. */
  id: number;
  file: AgentFile;
  /** Index of its file in path order. */
  fileIndex: number;
  line: number;
  endLine: number;
  heading?: string;
  /** Sentences as sorted arrays of word ids. */
  sentences: number[][];
}

/** Jaccard index of two sorted, duplicate-free id arrays. */
function jaccard(a: readonly number[], b: readonly number[]): number {
  let i = 0;
  let j = 0;
  let shared = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      shared++;
      i++;
      j++;
    } else if (a[i]! < b[j]!) i++;
    else j++;
  }
  return shared / (a.length + b.length - shared);
}

/** Sentences matched one-to-one, best score first, then by position: deterministic. */
function matchedSentences(matches: [number, number, number][]): number {
  matches.sort((x, y) => y[0] - x[0] || x[1] - y[1] || x[2] - y[2]);
  const usedA = new Set<number>();
  const usedB = new Set<number>();
  let m = 0;
  for (const [, a, b] of matches) {
    if (usedA.has(a) || usedB.has(b)) continue;
    usedA.add(a);
    usedB.add(b);
    m++;
  }
  return m;
}

/** Similarity of two sections: Jaccard over sentences, matched sentences counted as shared. */
export function sectionSimilarity(a: readonly string[][], b: readonly string[][]): number {
  const ids = new Map<string, number>();
  const toIds = (s: readonly string[]) =>
    s.map((w) => ids.get(w) ?? (ids.set(w, ids.size), ids.size - 1)).sort((x, y) => x - y);
  const sa = a.map(toIds);
  const sb = b.map(toIds);
  const matches: [number, number, number][] = [];
  sa.forEach((x, i) =>
    sb.forEach((y, j) => {
      const score = jaccard(x, y);
      if (score >= SENTENCE_MATCH) matches.push([score, i, j]);
    }),
  );
  const m = matchedSentences(matches);
  const union = sa.length + sb.length - m;
  return union === 0 ? 0 : m / union;
}

export function sectionsOf(ctx: CheckContext): Section[] {
  const words = new Map<string, number>();
  const out: Section[] = [];
  ctx.files.forEach((file, fileIndex) => {
    const text = ctx.read(file.path);
    if (text.includes('\0')) return; // binary: nothing to compare
    for (const unit of splitUnits(text)) {
      const sents = sentences(unit.prose);
      const distinct = new Set(sents.flat());
      if (distinct.size < MIN_SECTION_WORDS) continue;
      const section: Section = {
        id: out.length,
        file,
        fileIndex,
        line: unit.line,
        endLine: unit.endLine,
        sentences: sents.map((s) =>
          s
            .map((w) => words.get(w) ?? (words.set(w, words.size), words.size - 1))
            .sort((x, y) => x - y),
        ),
      };
      if (unit.heading !== undefined) section.heading = unit.heading;
      out.push(section);
    }
  });
  return out;
}

/**
 * Pairs of duplicate sections in different files, as `[lowerId, higherId]`, sorted. Candidate
 * sentence pairs come from an inverted index over sentence prefixes (prefix filtering): with
 * words ordered rarest first, two sets with Jaccard ≥ t always share a word within their first
 * `|x| − ceil(t·|x|) + 1` words, so the index finds every matching pair without comparing all.
 */
export function duplicatePairs(sections: readonly Section[]): [number, number][] {
  // Global word order: fewest sentences first, ties by id. Rare words make short posting lists.
  const df = new Map<number, number>();
  for (const s of sections)
    for (const sent of s.sentences) for (const w of sent) df.set(w, (df.get(w) ?? 0) + 1);
  const rank = new Map(
    [...df.keys()].sort((a, b) => df.get(a)! - df.get(b)! || a - b).map((w, i) => [w, i]),
  );

  // Every sentence, numbered globally, with its words in rank order.
  const owner: number[] = [];
  const position: number[] = [];
  const ordered: number[][] = [];
  for (const s of sections) {
    s.sentences.forEach((sent, k) => {
      owner.push(s.id);
      position.push(k);
      ordered.push(sent.map((w) => rank.get(w)!).sort((a, b) => a - b));
    });
  }

  // Every sentence pair across files that matches, grouped by section pair.
  const postings = new Map<number, number[]>();
  const pairMatches = new Map<number, [number, number, number][]>();
  const seenBy = new Int32Array(ordered.length).fill(-1);
  const n = sections.length;
  ordered.forEach((x, id) => {
    const s = sections[owner[id]!]!;
    const prefix = x.length - Math.ceil(SENTENCE_MATCH * x.length) + 1;
    for (let p = 0; p < prefix; p++) {
      for (const other of postings.get(x[p]!) ?? []) {
        if (seenBy[other] === id) continue;
        seenBy[other] = id;
        const t = sections[owner[other]!]!;
        if (t.fileIndex === s.fileIndex) continue;
        const y = ordered[other]!;
        // Length filter: Jaccard >= t needs t·|x| <= |y| <= |x|/t.
        if (y.length < SENTENCE_MATCH * x.length || x.length < SENTENCE_MATCH * y.length) continue;
        // Size filter: at most min(na, nb) sentences can match.
        const na = t.sentences.length;
        const nb = s.sentences.length;
        if (Math.min(na, nb) < SECTION_THRESHOLD * Math.max(na, nb)) continue;
        const score = jaccard(y, x);
        if (score < SENTENCE_MATCH) continue;
        const key = t.id * n + s.id;
        let list = pairMatches.get(key);
        if (!list) pairMatches.set(key, (list = []));
        list.push([score, position[other]!, position[id]!]);
      }
    }
    for (let p = 0; p < prefix; p++) {
      let list = postings.get(x[p]!);
      if (!list) postings.set(x[p]!, (list = []));
      list.push(id);
    }
  });

  const pairs: [number, number][] = [];
  for (const [key, matches] of pairMatches) {
    const a = Math.floor(key / n);
    const b = key % n;
    const na = sections[a]!.sentences.length;
    const nb = sections[b]!.sentences.length;
    const m = matchedSentences(matches);
    if (m / (na + nb - m) >= SECTION_THRESHOLD) pairs.push([a, b]);
  }
  return pairs.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
}

/** Characters (code points) of lines `from`..`to` (1-based), line terminators included. */
function rangeChars(text: string, from: number, to: number): number {
  const lines = text.split(/(?<=\n)/);
  let chars = 0;
  for (let i = from - 1; i < to && i < lines.length; i++) for (const _ of lines[i]!) chars++;
  return chars;
}

function codePoints(text: string): number {
  let chars = 0;
  for (const _ of text) chars++;
  return chars;
}

export const duplicateSection: Check = (ctx) => {
  const sections = sectionsOf(ctx);
  const pairs = duplicatePairs(sections);
  if (pairs.length === 0) return [];

  // Direct copies of each section, and groups of copies (connected components).
  const copies = new Map<number, number[]>();
  const parent = sections.map((s) => s.id);
  const find = (x: number): number => {
    while (parent[x] !== x) x = parent[x] = parent[parent[x]!]!;
    return x;
  };
  for (const [a, b] of pairs) {
    for (const [x, y] of [
      [a, b],
      [b, a],
    ] as const) {
      let list = copies.get(x);
      if (!list) copies.set(x, (list = []));
      list.push(y);
    }
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[Math.max(ra, rb)] = Math.min(ra, rb);
  }

  // Dead copies: in each group, every always-loaded copy after the first (path, then line).
  const live = new Map<number, number>();
  for (const id of [...copies.keys()].sort((a, b) => a - b)) {
    if (sections[id]!.file.load !== 'always') continue;
    const root = find(id);
    if (!live.has(root)) live.set(root, id);
  }

  const findings: Finding[] = [];
  for (const id of [...copies.keys()].sort((a, b) => a - b)) {
    const s = sections[id]!;
    const related = sections[Math.min(...copies.get(id)!)]!;
    const dead = s.file.load === 'always' && live.get(find(id)) !== id;
    let deadTokens = 0;
    if (dead) {
      const text = ctx.read(s.file.path);
      const total = codePoints(text);
      deadTokens =
        total === 0 ? 0 : Math.round((s.file.tokens * rangeChars(text, s.line, s.endLine)) / total);
    }
    const name = s.heading ? `The "${s.heading}" section` : 'This section';
    findings.push({
      rule: RULE,
      severity: 'warn',
      file: s.file.path,
      line: s.line,
      message: `${name} repeats ${related.file.path}:${related.line}.`,
      related: { file: related.file.path, line: related.line },
      deadTokens,
    });
  }
  return findings;
};
