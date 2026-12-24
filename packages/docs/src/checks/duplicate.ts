import { aliasesOf } from '../aliases.js';
import { toolsOf } from '../registry.js';
import { moreExpensive, type AgentFile, type CheckFinding as Finding } from '../report.js';
import type { Check, CheckContext } from './context.js';
import { deadTokensOf, measuresOf } from './dead.js';
import { NEG, isDistinctive, sentences, splitUnits, type Unit } from './sections.js';

/**
 * `duplicate/section` (spec §7): a section that says the same thing as a section in a different
 * agent file, allowing for rewording. Sections are compared as sets of sentences, each sentence a
 * set of content words. The values below are recorded in spec §7 with their reasons.
 */
export const RULE = 'duplicate/section';

/** Two sentences match when the Jaccard index of their word sets is at least this... */
export const SENTENCE_MATCH = 0.5;
/** ...and they share at least this many content words (the negation token not counted)... */
export const MIN_SHARED = 2;
/** ...and, sharing exactly `MIN_SHARED`, differ in at most this many words in all. */
export const MAX_UNSHARED_AT_MIN = 1;
/** Two sections are duplicates when the Jaccard index over their sentences is at least this. */
export const SECTION_THRESHOLD = 0.8;
/** Sections with fewer distinct content words are never compared: too little text to judge. */
export const MIN_SECTION_WORDS = 8;
/**
 * Words in more sentences than this are left out of the candidate index: too common to point at
 * a rule, and their posting lists would make the search quadratic. Found pairs are still compared
 * on every word.
 */
export const POSTING_CAP = 16;

/** Word ids and what is known about each word, shared by the sections of one run. */
export interface Vocabulary {
  /** Word id of each token string. */
  ids: Map<string, number>;
  /** Per word id: a distinctive token (spec §7), which never goes unmatched. */
  distinct: boolean[];
  /** Per word id: the negation token. */
  neg: boolean[];
}

export function vocabulary(): Vocabulary {
  return { ids: new Map(), distinct: [], neg: [] };
}

/** Sorted, duplicate-free word ids for a sentence's tokens. */
function toIds(v: Vocabulary, tokens: readonly string[]): number[] {
  return tokens
    .map((w) => {
      let id = v.ids.get(w);
      if (id === undefined) {
        id = v.ids.size;
        v.ids.set(w, id);
        v.distinct.push(isDistinctive(w));
        v.neg.push(w === NEG);
      }
      return id;
    })
    .sort((x, y) => x - y);
}

export interface Section {
  /** Global index: sections are numbered in path, then line order. */
  id: number;
  file: AgentFile;
  /** Index of its file in path order. */
  fileIndex: number;
  line: number;
  endLine: number;
  heading?: string;
  /** Sentences as sorted arrays of word ids in `vocab`. */
  sentences: number[][];
  vocab: Vocabulary;
}

/**
 * How well two sentences match (spec §7): their Jaccard index, or -1 when they do not match.
 * They never match when either has a distinctive word the other lacks (so opposite polarity,
 * a different tool name or a different code span never matches), when they share fewer than
 * `MIN_SHARED` content words, or when, sharing exactly that many, they differ in more than
 * `MAX_UNSHARED_AT_MIN`.
 */
export function sentenceScore(a: readonly number[], b: readonly number[], v: Vocabulary): number {
  let i = 0;
  let j = 0;
  let shared = 0;
  let sharedContent = 0;
  while (i < a.length && j < b.length) {
    const x = a[i]!;
    const y = b[j]!;
    if (x === y) {
      shared++;
      if (!v.neg[x]) sharedContent++;
      i++;
      j++;
    } else if (x < y) {
      if (v.distinct[x]) return -1;
      i++;
    } else {
      if (v.distinct[y]) return -1;
      j++;
    }
  }
  for (; i < a.length; i++) if (v.distinct[a[i]!]) return -1;
  for (; j < b.length; j++) if (v.distinct[b[j]!]) return -1;
  const unshared = a.length + b.length - 2 * shared;
  if (sharedContent < MIN_SHARED) return -1;
  if (sharedContent === MIN_SHARED && unshared > MAX_UNSHARED_AT_MIN) return -1;
  const score = shared / (shared + unshared);
  return score >= SENTENCE_MATCH ? score : -1;
}

/** Identical sentences of a section, grouped: each group's sentence and its positions, ascending. */
function groupSentences(xs: readonly number[][]): { sentence: readonly number[]; at: number[] }[] {
  const byKey = new Map<string, { sentence: readonly number[]; at: number[] }>();
  xs.forEach((x, i) => {
    const key = x.join(',');
    const group = byKey.get(key);
    if (group) group.at.push(i);
    else byKey.set(key, { sentence: x, at: [i] });
  });
  return [...byKey.values()];
}

/**
 * Similarity of two sections (spec §7): sentences matched one to one, best score first, then by
 * position; `m / (|A| + |B| − m)` for `m` matched pairs. It is 0 when a word goes unmatched in
 * two or more matched pairs on the same side: the same template about a different subject
 * (two `## Commands` lists for different packages).
 *
 * Identical sentences are scored once per pair of distinct sentences, and the greedy pairing
 * runs over those groups, so a section that repeats one sentence a thousand times costs as much
 * as one that says it once. The pairing is the same as sorting every matching pair of positions
 * by score, then position: at each score, positions of A in order each take the first unused
 * position of B among the groups that match it at that score (a group's positions are used in
 * order, so that is the smallest head among those groups).
 */
export function compareSections(
  a: readonly number[][],
  b: readonly number[][],
  v: Vocabulary,
): number {
  const ga = groupSentences(a);
  const gb = groupSentences(b);
  // Per score, the matching group pairs: score -> group of A -> groups of B.
  const levels = new Map<number, Map<number, number[]>>();
  ga.forEach((x, gi) =>
    gb.forEach((y, gj) => {
      const score = sentenceScore(x.sentence, y.sentence, v);
      if (score < 0) return;
      let level = levels.get(score);
      if (!level) levels.set(score, (level = new Map()));
      let list = level.get(gi);
      if (!list) level.set(gi, (list = []));
      list.push(gj);
    }),
  );
  const usedA = new Uint8Array(a.length);
  const head = new Int32Array(gb.length); // next unused position in each group of B
  const pairs: [number, number][] = [];
  for (const score of [...levels.keys()].sort((x, y) => y - x)) {
    const level = levels.get(score)!;
    const positions: [number, number][] = [];
    for (const gi of level.keys()) for (const i of ga[gi]!.at) positions.push([i, gi]);
    positions.sort((x, y) => x[0] - y[0]);
    for (const [i, gi] of positions) {
      if (usedA[i]) continue;
      let best = -1;
      for (const gj of level.get(gi)!) {
        const at = gb[gj]!.at;
        if (head[gj]! < at.length && (best === -1 || at[head[gj]!]! < gb[best]!.at[head[best]!]!))
          best = gj;
      }
      if (best === -1) continue;
      usedA[i] = 1;
      pairs.push([i, gb[best]!.at[head[best]!++]!]);
    }
  }
  const m = pairs.length;
  const union = a.length + b.length - m;
  if (union === 0 || m === 0) return 0;
  const unmatchedA = new Map<number, number>();
  const unmatchedB = new Map<number, number>();
  const repeats = (x: readonly number[], y: readonly number[], seen: Map<number, number>) => {
    const other = new Set(y);
    for (const w of x) {
      if (other.has(w)) continue;
      const n = (seen.get(w) ?? 0) + 1;
      if (n > 1) return true;
      seen.set(w, n);
    }
    return false;
  };
  for (const [i, j] of pairs) {
    if (repeats(a[i]!, b[j]!, unmatchedA) || repeats(b[j]!, a[i]!, unmatchedB)) return 0;
  }
  return m / union;
}

/** Similarity of two sections given as token sentences (from `sentences()`). */
export function sectionSimilarity(a: readonly string[][], b: readonly string[][]): number {
  const v = vocabulary();
  return compareSections(
    a.map((s) => toIds(v, s)),
    b.map((s) => toIds(v, s)),
    v,
  );
}

function byPath(a: AgentFile, b: AgentFile): number {
  return a.path < b.path ? -1 : a.path > b.path ? 1 : 0;
}

/**
 * The run's agent files, one per real file, sorted by path. Paths that resolve to the same real
 * file (a symlink, {@link aliasesOf}) are one file: the first by path stands for it, with the
 * harnesses of all its paths and the most expensive of their loads, so every tool that reads it
 * through any path counts (spec §7). The score maps dead lines back the same way (spec §8).
 */
export function realFiles(ctx: CheckContext): AgentFile[] {
  const aliases = aliasesOf(ctx.root, ctx.files);
  const byPathName = new Map(ctx.files.map((f) => [f.path, f]));
  const out: AgentFile[] = [];
  for (const file of [...ctx.files].sort(byPath)) {
    const group = aliases.get(file.path) ?? [file.path];
    if (group[0] !== file.path) continue;
    let kept = file;
    for (const path of group.slice(1)) {
      const other = byPathName.get(path)!;
      kept = {
        ...kept,
        harnesses: [...new Set([...kept.harnesses, ...other.harnesses])].sort(),
        load: moreExpensive(kept.load, other.load),
      };
    }
    out.push(kept);
  }
  return out;
}

/**
 * The sections of the run's agent files (one per real file, {@link realFiles}), numbered in path,
 * then line order, whatever order the files came in.
 */
export function sectionsOf(ctx: CheckContext): Section[] {
  const vocab = vocabulary();
  const out: Section[] = [];
  // A text's units and their sentences, once per distinct text: mirrored agent files are
  // byte-identical copies (half of packmind's 406, CD-44), and splitting is pure.
  const parsed = new Map<string, { unit: Unit; sents: string[][] }[]>();
  const unitsOf = (text: string) => {
    let units = parsed.get(text);
    if (units === undefined) {
      units = [];
      for (const unit of splitUnits(text)) {
        const sents = sentences(unit.prose);
        const distinct = new Set(sents.flat());
        distinct.delete(NEG);
        if (distinct.size >= MIN_SECTION_WORDS) units.push({ unit, sents });
      }
      parsed.set(text, units);
    }
    return units;
  };
  realFiles(ctx).forEach((file, fileIndex) => {
    const text = ctx.read(file.path);
    if (text.includes('\0')) return; // binary: nothing to compare
    for (const { unit, sents } of unitsOf(text)) {
      const section: Section = {
        id: out.length,
        file,
        fileIndex,
        line: unit.line,
        endLine: unit.endLine,
        sentences: sents.map((s) => toIds(vocab, s)),
        vocab,
      };
      if (unit.heading !== undefined) section.heading = unit.heading;
      out.push(section);
    }
  });
  return out;
}

/** A sentence of `n` words (rarest first) shares a word with any match within its first this many. */
function prefixLength(n: number): number {
  return n - Math.ceil(SENTENCE_MATCH * n) + 1;
}

/** How many of a section's `n` sentences (rarest first) must probe: one of them is matched. */
function probeCount(n: number): number {
  return n - Math.ceil(SECTION_THRESHOLD * n - 1e-9) + 1;
}

/**
 * Pairs of duplicate sections in different files, as `[lowerId, higherId]`, sorted.
 *
 * Candidates come from an inverted index over sentence prefixes (prefix filtering): with words
 * ordered rarest first, two sets with Jaccard ≥ t always share a word within their first
 * `|x| − ceil(t·|x|) + 1` words. Words in more than `POSTING_CAP` sentences are not indexed.
 * Only a few sentences of each section probe the index: a duplicate needs at least 80% of a
 * section's sentences matched, so one of any `n − ceil(0.8·n) + 1` of them is. Each candidate
 * pair of sections is then compared in full. The work is bounded by sentences × prefix × cap.
 */
export function duplicatePairs(sections: readonly Section[]): [number, number][] {
  if (sections.length < 2) return [];
  const v = sections[0]!.vocab;

  // Global word order: fewest sentences first, ties by id. Rare words make short posting lists.
  const df = new Int32Array(v.ids.size);
  for (const s of sections) for (const sent of s.sentences) for (const w of sent) df[w]!++;
  const rank = new Int32Array(v.ids.size);
  [...df.keys()].sort((a, b) => df[a]! - df[b]! || a - b).forEach((w, i) => (rank[w] = i));
  const byRank = (sent: readonly number[]) => sent.map((w) => rank[w]!).sort((a, b) => a - b);
  const wordAt = [...df.keys()].sort((a, b) => rank[a]! - rank[b]!);

  // Every sentence, numbered globally, with its words in rank order; the index over prefixes.
  const owner: number[] = [];
  const position: number[] = [];
  const ordered: number[][] = [];
  const postings = new Map<number, number[]>();
  for (const s of sections) {
    s.sentences.forEach((sent, k) => {
      const id = ordered.length;
      const x = byRank(sent);
      owner.push(s.id);
      position.push(k);
      ordered.push(x);
      for (let p = 0; p < prefixLength(x.length); p++) {
        if (df[wordAt[x[p]!]!]! > POSTING_CAP) break; // rank order: the rest are as common
        let list = postings.get(x[p]!);
        if (!list) postings.set(x[p]!, (list = []));
        list.push(id);
      }
    });
  }

  // Probe with each section's rarest sentences; collect candidate section pairs.
  const n = sections.length;
  const candidates = new Set<number>();
  const seenBy = new Int32Array(ordered.length).fill(-1);
  let first = 0;
  for (const s of sections) {
    const count = s.sentences.length;
    const ids = Array.from({ length: count }, (_, k) => first + k);
    first += count;
    ids.sort((a, b) => ordered[a]![0]! - ordered[b]![0]! || a - b);
    const probes = ids.slice(0, probeCount(count));
    for (const id of probes) {
      const x = ordered[id]!;
      for (let p = 0; p < prefixLength(x.length); p++) {
        for (const other of postings.get(x[p]!) ?? []) {
          if (seenBy[other] === id) continue;
          seenBy[other] = id;
          const t = sections[owner[other]!]!;
          if (t.fileIndex === s.fileIndex) continue;
          const key = Math.min(s.id, t.id) * n + Math.max(s.id, t.id);
          if (candidates.has(key)) continue;
          // Size filter: at most min(na, nb) sentences can match.
          const na = t.sentences.length;
          if (Math.min(na, count) < SECTION_THRESHOLD * Math.max(na, count)) continue;
          const y = ordered[other]!;
          if (y.length < SENTENCE_MATCH * x.length || x.length < SENTENCE_MATCH * y.length)
            continue;
          const xs = s.sentences[position[id]!]!;
          const ys = t.sentences[position[other]!]!;
          if (sentenceScore(xs, ys, v) >= 0) candidates.add(key);
        }
      }
    }
  }

  const pairs: [number, number][] = [];
  for (const key of [...candidates].sort((a, b) => a - b)) {
    const a = Math.floor(key / n);
    const b = key % n;
    const sim = compareSections(sections[a]!.sentences, sections[b]!.sentences, v);
    if (sim >= SECTION_THRESHOLD) pairs.push([a, b]);
  }
  return pairs;
}

/** Each file index's compared sections, in line order. */
function sectionsByFile(sections: readonly Section[]): Map<number, Section[]> {
  const byFile = new Map<number, Section[]>();
  for (const s of sections) {
    let list = byFile.get(s.fileIndex);
    if (!list) byFile.set(s.fileIndex, (list = []));
    list.push(s);
  }
  return byFile;
}

/** The message of a whole copied file's finding; the agent format recognizes it (spec §9). */
export function wholeFileMessage(other: string, sectionCount: number): string {
  return `This file repeats ${other}, section for section (${sectionCount} sections).`;
}

/** Whole copied files need at least this many compared sections: one section is one finding anyway. */
export const MIN_WHOLE_SECTIONS = 2;

/**
 * For sections of `own`: whether a section of `theirs` duplicates it (`isDuplicate`), searched
 * through the same prefix filtering as {@link duplicatePairs}, but with words ranked and capped by
 * how many sentences of these two files hold them. A word too common across the repo to index is
 * usually rare within one file pair, which is what a whole copy needs. Words in more than
 * `POSTING_CAP` of the pair's sentences are not indexed, so each section costs at most
 * probes × prefix × cap full comparisons (Copilot round 1 on PR #52). A duplicate is missed only
 * when none of its probe sentences shares an indexed word with its match.
 */
function pairIndex(
  own: readonly Section[],
  theirs: readonly Section[],
  isDuplicate: (a: Section, b: Section) => boolean,
): (s: Section) => boolean {
  const df = new Map<number, number>();
  for (const s of [...own, ...theirs])
    for (const sent of s.sentences) for (const w of sent) df.set(w, (df.get(w) ?? 0) + 1);
  const order = (sent: readonly number[]) =>
    [...sent].sort((x, y) => df.get(x)! - df.get(y)! || x - y);
  /** The indexed words of a sentence's prefix, rarest first. */
  const prefix = (x: readonly number[]) => {
    const out: number[] = [];
    for (let p = 0; p < prefixLength(x.length); p++) {
      if (df.get(x[p]!)! > POSTING_CAP) break; // rank order: the rest are as common
      out.push(x[p]!);
    }
    return out;
  };
  const postings = new Map<number, number[]>(); // word -> sections of `theirs` (indexes, ascending)
  theirs.forEach((t, ti) => {
    for (const sent of t.sentences) {
      for (const w of prefix(order(sent))) {
        let list = postings.get(w);
        if (!list) postings.set(w, (list = []));
        if (list.at(-1) !== ti) list.push(ti);
      }
    }
  });
  const rarity = (x: readonly number[]) =>
    x.length === 0 ? Number.MAX_SAFE_INTEGER : df.get(x[0]!)!;
  return (s) => {
    const probes = s.sentences
      .map(order)
      .sort((x, y) => rarity(x) - rarity(y) || (x[0] ?? 0) - (y[0] ?? 0))
      .slice(0, probeCount(s.sentences.length));
    const seen = new Set<number>();
    for (const x of probes) {
      for (const w of prefix(x)) {
        for (const ti of postings.get(w) ?? []) {
          if (seen.has(ti)) continue;
          seen.add(ti);
          if (isDuplicate(s, theirs[ti]!)) return true;
        }
      }
    }
    return false;
  };
}

/**
 * Whole copies (spec §7): per file index, the other files it copies as a whole, in path order.
 * Files F and G are whole copies when each has at least `MIN_WHOLE_SECTIONS` compared sections,
 * every compared section of F duplicates a section of G, and every compared section of G one of
 * F. Only file pairs that share a found pair are candidates. A section with no found pair in the
 * other file is covered when that file has a section with the same normalized sentences, or one
 * that duplicates it compared in full: the candidate index can miss a pair whose words are all
 * too common to index (spec §7, Scale), which a repo that keeps every file three times makes
 * likely, and identical text can score below the threshold when some of its sentences are too
 * short to match (a sentence with one content word matches nothing, not even itself). Those
 * extra comparisons only decide the report's shape: dead text still comes from found pairs.
 * The sections compared in full come from {@link pairIndex}, so a file pair costs about its
 * size, not the product of its section counts. Stops at a file pair's first uncovered section.
 */
export function wholeCopies(
  sections: readonly Section[],
  copies: ReadonlyMap<number, readonly number[]>,
  byFile: ReadonlyMap<number, readonly Section[]> = sectionsByFile(sections),
): Map<number, number[]> {
  if (sections.length === 0) return new Map();
  const v = sections[0]!.vocab;
  const isDuplicate = (a: Section, b: Section) => {
    const na = a.sentences.length;
    const nb = b.sentences.length;
    if (Math.min(na, nb) < SECTION_THRESHOLD * Math.max(na, nb)) return false;
    return compareSections(a.sentences, b.sentences, v) >= SECTION_THRESHOLD;
  };
  const keyOf = (s: Section) => s.sentences.map((x) => x.join(',')).join('|');
  const keys = new Map<number, Set<string>>();
  const keysOf = (g: number) => {
    let set = keys.get(g);
    if (!set) keys.set(g, (set = new Set(byFile.get(g)!.map(keyOf))));
    return set;
  };
  const coverage = new Map<string, boolean>();
  /** Every compared section of `f` is in `g`: a found pair, the same text, or a full comparison. */
  const covers = (f: number, g: number) => {
    const key = `${f},${g}`;
    let known = coverage.get(key);
    if (known === undefined) {
      let inG: ((s: Section) => boolean) | undefined; // built once a section needs it
      known = byFile
        .get(f)!
        .every(
          (s) =>
            (copies.get(s.id) ?? []).some((c) => sections[c]!.fileIndex === g) ||
            keysOf(g).has(keyOf(s)) ||
            (inG ??= pairIndex(byFile.get(f)!, byFile.get(g)!, isDuplicate))(s),
        );
      coverage.set(key, known);
    }
    return known;
  };
  const out = new Map<number, number[]>();
  for (const [f, own] of byFile) {
    if (own.length < MIN_WHOLE_SECTIONS) continue;
    const candidates = new Set<number>();
    for (const s of own)
      for (const c of copies.get(s.id) ?? []) candidates.add(sections[c]!.fileIndex);
    const partners = [...candidates]
      .filter((g) => byFile.get(g)!.length >= MIN_WHOLE_SECTIONS && covers(f, g) && covers(g, f))
      .sort((a, b) => a - b);
    if (partners.length > 0) out.set(f, partners);
  }
  return out;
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

  // Dead copies: a copy is dead when one agent tool loads it always and also loads an earlier
  // copy of its group always (path, then line). Copies read by different tools are not dead.
  // `deadForAll`: every tool that loads the copy loads an earlier one, so removing it loses
  // nothing; a copy dead for one tool can still be the only copy another tool reads.
  const firstByTool = new Map<string, number>();
  const dead = new Set<number>();
  const deadForAll = new Set<number>();
  for (const id of [...copies.keys()].sort((a, b) => a - b)) {
    const file = sections[id]!.file;
    if (file.load !== 'always') continue;
    const tools = toolsOf(file.harnesses);
    let all = tools.length > 0;
    for (const tool of tools) {
      const key = `${find(id)}\0${tool}`;
      if (!firstByTool.has(key)) {
        firstByTool.set(key, id);
        all = false;
      } else dead.add(id);
    }
    if (all) deadForAll.add(id);
  }

  // Per section, its per-section dead lines and dead tokens (spec §8).
  const deadOf = (id: number) => {
    const s = sections[id]!;
    if (!dead.has(id)) return { deadTokens: 0 };
    const lines = [s.line, s.endLine] as const;
    return { deadTokens: deadTokensOf(measuresOf(ctx, s.file), [lines]), deadLines: lines };
  };

  const byFile = sectionsByFile(sections);
  const whole = wholeCopies(sections, copies, byFile);
  const reported = new Set<number>(); // whole copied files already reported
  const findings: Finding[] = [];
  for (const id of [...copies.keys()].sort((a, b) => a - b)) {
    const s = sections[id]!;
    const partners = whole.get(s.fileIndex);
    if (partners) {
      // A whole copied file: one finding, at its first compared section, carrying the dead
      // lines and dead tokens its sections would have had (spec §7, §8). Its first section may
      // have no found pair (see wholeCopies), so `s` can be a later one: start at `own[0]`, the
      // line the other side's `related` names, or the agent format says the pair twice. It is
      // `removable` only when every compared section is dead for every tool that loads it: the
      // agent format then advises deleting the file, and never otherwise (Copilot round 2).
      if (reported.has(s.fileIndex)) continue;
      reported.add(s.fileIndex);
      const own = byFile.get(s.fileIndex)!;
      const other = byFile.get(partners[0]!)![0]!;
      const parts = own.map((t) => deadOf(t.id));
      const deadLines = parts.flatMap((p) => (p.deadLines ? [p.deadLines] : []));
      findings.push({
        rule: RULE,
        severity: 'warn',
        file: s.file.path,
        line: own[0]!.line,
        endLine: own.at(-1)!.endLine,
        message: wholeFileMessage(other.file.path, own.length),
        related: { file: other.file.path, line: other.line },
        deadTokens: parts.reduce((sum, p) => sum + p.deadTokens, 0),
        ...(deadLines.length > 0 && { deadLines }),
        ...(own.every((t) => deadForAll.has(t.id)) && { removable: true as const }),
      });
      continue;
    }
    const related = sections[Math.min(...copies.get(id)!)]!;
    // A dead copy's text is its section's lines (spec §8); a copy that is not dead has none.
    const { deadTokens, deadLines } = deadOf(id);
    const name = s.heading ? `The "${s.heading}" section` : 'This section';
    findings.push({
      rule: RULE,
      severity: 'warn',
      file: s.file.path,
      line: s.line,
      endLine: s.endLine,
      message: `${name} repeats ${related.file.path}:${related.line}.`,
      related: { file: related.file.path, line: related.line },
      deadTokens,
      ...(deadLines && { deadLines: [deadLines] }),
    });
  }
  return findings;
};
