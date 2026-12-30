import type { MatcherUse, TestCase } from '../../types.js';
import type { Pair } from './types.js';

export interface Matching {
  pairs: Pair[];
  /** In `before` only. */
  removed: TestCase[];
  /** In `after` only. */
  added: TestCase[];
}

/** Names below this similarity are different tests. */
export const DEFAULT_NAME_THRESHOLD = 0.6;

/** 1 for identical strings, 0 for nothing in common. Case-insensitive Levenshtein ratio. */
export function nameSimilarity(a: string, b: string): number {
  const x = a.toLowerCase();
  const y = b.toLowerCase();
  if (x === y) return 1;
  if (x.length === 0 || y.length === 0) return 0;
  let prev = Array.from({ length: y.length + 1 }, (_, j) => j);
  for (let i = 1; i <= x.length; i++) {
    const row = [i];
    for (let j = 1; j <= y.length; j++) {
      const cost = x.charCodeAt(i - 1) === y.charCodeAt(j - 1) ? 0 : 1;
      row[j] = Math.min(prev[j]! + 1, row[j - 1]! + 1, prev[j - 1]! + cost);
    }
    prev = row;
  }
  return 1 - prev[y.length]! / Math.max(x.length, y.length);
}

/** The test's own name. Older summaries have no `title`: it is the end of the id then. */
export const titleOf = (t: TestCase): string => {
  if (t.title !== undefined) return t.title;
  const i = t.id.lastIndexOf(' > ');
  return i === -1 ? t.id : t.id.slice(i + 3);
};

/** The `describe` names around a test, as a string. */
const suiteOf = (t: TestCase): string =>
  t.id.slice(0, Math.max(0, t.id.length - titleOf(t).length));

/**
 * The tests of one file, before and after, and what has been matched so far. Matching happens in
 * steps so that the cheap, certain ones (same id, same body) can run across every file before the
 * fuzzy one (similar name) runs in any.
 */
export interface Pool {
  /** Every test of the file, before and after, in source order: what places are counted in. */
  all: { before: readonly TestCase[]; after: readonly TestCase[] };
  pairs: Pair[];
  /** Not matched yet, in `before` only. */
  removed: TestCase[];
  /** Not matched yet, in `after` only. */
  added: TestCase[];
}

export function createPool(before: readonly TestCase[], after: readonly TestCase[]): Pool {
  return { all: { before, after }, pairs: [], removed: [...before], added: [...after] };
}

function take(pool: Pool, b: TestCase, a: TestCase, via: Pair['via']): void {
  pool.pairs.push({ before: b, after: a, via });
  pool.removed = pool.removed.filter((t) => t !== b);
  pool.added = pool.added.filter((t) => t !== a);
}

/** The id without the ` #2` that numbers a repeated title. */
const baseId = (t: TestCase): string => {
  if (t.title === undefined || t.id.endsWith(t.title)) return t.id;
  return t.id.replace(/ #\d+$/, '');
};

/**
 * Step 1: the same id. When a title is repeated in a suite its tests are numbered in source
 * order, which says nothing about which is which: swapping two `test('x')` swaps their numbers.
 * So among tests that share a title, identical bodies are matched first and the numbering is
 * only used for what is left.
 */
export function pairById(pool: Pool): void {
  const groups = new Map<string, { before: TestCase[]; after: TestCase[] }>();
  const group = (t: TestCase): { before: TestCase[]; after: TestCase[] } => {
    const key = baseId(t);
    const g = groups.get(key) ?? { before: [], after: [] };
    groups.set(key, g);
    return g;
  };
  for (const t of pool.removed) group(t).before.push(t);
  for (const t of pool.added) group(t).after.push(t);

  for (const g of groups.values()) {
    if (g.before.length === 1 && g.after.length === 1) {
      // not repeated: the same test, whatever its number
      if (g.before[0]!.id === g.after[0]!.id) take(pool, g.before[0]!, g.after[0]!, 'id');
      continue;
    }
    // a repeated title: bodies first, then the numbering for whatever is left
    for (const b of g.before) {
      const a = g.after.find((t) => pool.added.includes(t) && t.bodyHash === b.bodyHash);
      if (a) take(pool, b, a, 'body');
    }
    for (const b of g.before) {
      if (!pool.removed.includes(b)) continue;
      const a = g.after.find((t) => pool.added.includes(t) && t.id === b.id);
      if (a) take(pool, b, a, 'id');
    }
  }
}

/**
 * Step 2: the same body, so the test was renamed or moved. A test is looked for in its own file
 * first, then in `others`; a match in another file is a pair of the file it moved to.
 */
export function pairByBody(pool: Pool, others: readonly Pool[] = []): void {
  for (const b of pool.removed) {
    for (const target of [pool, ...others]) {
      const a = target.added.find((t) => t.bodyHash === b.bodyHash);
      if (!a) continue;
      pool.removed = pool.removed.filter((t) => t !== b);
      target.added = target.added.filter((t) => t !== a);
      target.pairs.push({ before: b, after: a, via: 'body' });
      break;
    }
  }
}

/**
 * Step 3: a similar name, best match first. Only the test's own title is compared, not the
 * `describe` names around it: a long suite name shared by two unrelated tests must not make them
 * look like one test. Among equal names the pair in the same suite wins, then the one that
 * stayed closest to where it was.
 */
export function pairByName(pool: Pool, nameThreshold = DEFAULT_NAME_THRESHOLD): void {
  const candidates: { b: TestCase; a: TestCase; score: number; sameSuite: boolean; gap: number }[] =
    [];
  for (const b of pool.removed) {
    for (const a of pool.added) {
      const score = nameSimilarity(titleOf(b), titleOf(a));
      if (score >= nameThreshold) {
        candidates.push({
          b,
          a,
          score,
          sameSuite: suiteOf(b) === suiteOf(a),
          gap: Math.abs(b.loc.line - a.loc.line),
        });
      }
    }
  }
  candidates.sort(
    (x, y) => y.score - x.score || Number(y.sameSuite) - Number(x.sameSuite) || x.gap - y.gap,
  );
  for (const { b, a } of candidates) {
    if (pool.removed.includes(b) && pool.added.includes(a)) take(pool, b, a, 'name');
  }
}

/** How much of a removed test has to be in an added one for it to be the same test, rewritten. */
export const MIN_WORD_CONTAINMENT = 0.9;
/** A test written with fewer names and values than this looks like too many others to tell. */
export const MIN_WORDS = 8;

/**
 * Step 4: nearly everything the old test was written with is in one new test, so it was renamed
 * and extended, however different the titles are. Best match first. The pair is judged by the
 * other gates like any other, so a copy that asserts less is still reported.
 */
export function pairByWords(pool: Pool): void {
  const candidates: { b: TestCase; a: TestCase; score: number; gap: number }[] = [];
  for (const b of pool.removed) {
    if (!b.words || b.words.length < MIN_WORDS) continue;
    for (const a of pool.added) {
      const now = new Set(a.words);
      const score = b.words.filter((w) => now.has(w)).length / b.words.length;
      if (score >= MIN_WORD_CONTAINMENT) {
        candidates.push({ b, a, score, gap: Math.abs(b.loc.line - a.loc.line) });
      }
    }
  }
  candidates.sort((x, y) => y.score - x.score || x.gap - y.gap);
  for (const { b, a } of candidates) {
    if (pool.removed.includes(b) && pool.added.includes(a)) take(pool, b, a, 'words');
  }
}

/** Words two titles need in common, of all the words in either, to be one title reworded. */
export const MIN_TITLE_WORDS = 0.6;
/** How much of a removed test's words an added one needs when it repeats all of its checks. */
export const MIN_CHECKED_CONTAINMENT = 0.8;

const titleWords = (t: TestCase): Set<string> =>
  new Set(
    titleOf(t)
      .toLowerCase()
      .match(/[\p{L}\p{N}]{3,}/gu) ?? [],
  );

function titleOverlap(x: TestCase, y: TestCase): number {
  const a = titleWords(x);
  const b = titleWords(y);
  let both = 0;
  for (const w of b) if (a.has(w)) both++;
  return both === 0 ? 0 : both / (a.size + b.size - both);
}

/** Every item of `need` has its own equal in `have`. */
function hasAll(have: readonly string[], need: readonly string[]): boolean {
  const left = [...have];
  return need.every((k) => {
    const i = left.indexOf(k);
    if (i !== -1) left.splice(i, 1);
    return i !== -1;
  });
}

const matcherKind = (m: MatcherUse): string => `${m.negated ? '!' : ''}${m.name}`;
/** Matchers whose argument says what is checked, not which value is expected. */
const SELECTING_MATCHERS = /property|attribute|style|key|nth/i;

/**
 * The matcher and what it checks, whatever value it expects. Undefined when what is checked is not
 * known: no subject, or one written in terms of a helper's parameters.
 */
const checkKind = (m: MatcherUse): string | undefined => {
  if (m.subjectKey === undefined || m.viaHelper) return undefined;
  const selector = SELECTING_MATCHERS.test(m.name) ? ` ${m.argsKey ?? ''}` : '';
  return `${matcherKind(m)} ${m.subjectKey}${selector}`;
};

/**
 * Whether the old test has two different checks or more and the new one has every one of them.
 * A check written twice is one check: one is too little to tell two tests apart.
 */
const checksRepeated = (b: TestCase, a: TestCase): boolean => {
  const distinct = new Set(b.matchers.map((m) => `${checkKind(m)} ${m.argsKey} ${m.step}`));
  if (distinct.size < 2) return false;
  const need = b.matchers.map(checkKind);
  const have = a.matchers.map(checkKind).filter((k) => k !== undefined);
  return need.every((k) => k !== undefined) && hasAll(have, need as string[]);
};

/** Whether every statement of the old body is in the new one, whatever values it expects. */
const stepsRepeated = (b: TestCase, a: TestCase): boolean =>
  b.steps !== undefined && hasAll(a.steps ?? [], b.steps);

function wordContainment(b: TestCase, a: TestCase): number {
  if (!b.words?.length) return 0;
  const now = new Set(a.words);
  return b.words.filter((w) => now.has(w)).length / b.words.length;
}

/**
 * Step 5: renamed and rewritten. The new test still has a matcher of each kind the old one had, and
 * either its title is the old one reworded, or it checks the same things in mostly the same words
 * and only the expected values or the title differ. Judged by the other gates like any other pair.
 */
export function pairByRewrite(pool: Pool): void {
  const candidates: { b: TestCase; a: TestCase; score: number; gap: number }[] = [];
  for (const b of pool.removed) {
    if (b.matchers.length === 0) continue;
    for (const a of pool.added) {
      const title = titleOverlap(b, a);
      const reworded =
        title >= MIN_TITLE_WORDS &&
        hasAll(a.matchers.map(matcherKind), b.matchers.map(matcherKind));
      const words = wordContainment(b, a);
      // one assertion is too little to tell two tests apart
      const rechecked =
        b.matchers.length > 1 &&
        words >= MIN_CHECKED_CONTAINMENT &&
        checksRepeated(b, a) &&
        stepsRepeated(b, a);
      if (reworded || rechecked) {
        candidates.push({ b, a, score: title + words, gap: Math.abs(b.loc.line - a.loc.line) });
      }
    }
  }
  candidates.sort((x, y) => y.score - x.score || x.gap - y.gap);
  for (const { b, a } of candidates) {
    if (pool.removed.includes(b) && pool.added.includes(a)) take(pool, b, a, 'rewrite');
  }
}

/** Names called in both tests: at least a third of those called in either (Jaccard). */
export const MIN_CALL_OVERLAP = 1 / 3;

function similarCalls(b: TestCase, a: TestCase): boolean {
  if (!b.calls || !a.calls || b.calls.length === 0 || a.calls.length === 0) return false;
  const left = new Set(b.calls);
  let both = 0;
  for (const n of a.calls) if (left.has(n)) both++;
  if (both / (left.size + a.calls.length - both) < MIN_CALL_OVERLAP) return false;
  // and either the titles still share a word, or they call a good number of the same things:
  // two different one-line tests that happen to call the same function are not the same test
  return both >= MIN_SHARED_CALLS || sharesWord(titleOf(b), titleOf(a));
}

/** Calls in common that make two tests alike even when their titles share nothing. */
export const MIN_SHARED_CALLS = 3;

const words = (title: string): Set<string> =>
  new Set(title.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? []);

function sharesWord(x: string, y: string): boolean {
  const left = words(x);
  for (const w of words(y)) if (left.has(w)) return true;
  return false;
}

/**
 * Suites that were renamed: a `describe` name that is gone after the change, whose tests that were
 * matched now sit in one suite of the new file. Most of its matched tests must agree on where they
 * went, so a suite split in two is not taken for a rename.
 */
function renamedSuites(pool: Pool, anchors: readonly Pair[]): Map<string, string> {
  const now = new Set(pool.all.after.map(suiteOf));
  const moves = new Map<string, Map<string, number>>();
  for (const p of anchors) {
    const from = suiteOf(p.before);
    const to = suiteOf(p.after);
    if (from === to || now.has(from)) continue;
    const counts = moves.get(from) ?? new Map<string, number>();
    counts.set(to, (counts.get(to) ?? 0) + 1);
    moves.set(from, counts);
  }
  const out = new Map<string, string>();
  for (const [from, counts] of moves) {
    const total = [...counts.values()].reduce((a, b) => a + b, 0);
    const [to, n] = [...counts].sort((x, y) => y[1] - x[1])[0]!;
    if (n * 2 > total) out.set(from, to);
  }
  return out;
}

/**
 * Step 6: the same place. A test that was renamed and rewritten has neither the same name nor the
 * same body, but it still sits between the same two tests that did not change. Within one suite,
 * the removed and added tests that sit in the same gap between matched tests are taken to be the
 * same tests, in order, as many as there are on the shorter side. A gap with more removed than
 * added tests leaves the extra ones removed; one with more added leaves the extra ones added.
 * Only used when the matched tests keep their order, which says the file was edited in place.
 */
export function pairByPosition(pool: Pool): void {
  const before = new Set(pool.all.before);
  const after = new Set(pool.all.after);
  const anchors = pool.pairs
    .filter((p) => before.has(p.before) && after.has(p.after))
    .sort((x, y) => x.before.loc.line - y.before.loc.line);
  for (let i = 1; i < anchors.length; i++) {
    if (anchors[i]!.after.loc.line < anchors[i - 1]!.after.loc.line) return; // reordered
  }
  const gapBefore = (t: TestCase): number =>
    anchors.filter((p) => p.before.loc.line < t.loc.line).length;
  const gapAfter = (t: TestCase): number =>
    anchors.filter((p) => p.after.loc.line < t.loc.line).length;
  const renamed = renamedSuites(pool, anchors);
  const key = (suite: string, gap: number): string => `${suite}\u0000${gap}`;
  const removed = new Map<string, TestCase[]>();
  for (const t of pool.removed) {
    const k = key(renamed.get(suiteOf(t)) ?? suiteOf(t), gapBefore(t));
    removed.set(k, [...(removed.get(k) ?? []), t]);
  }
  const added = new Map<string, TestCase[]>();
  for (const t of pool.added) {
    const k = key(suiteOf(t), gapAfter(t));
    added.set(k, [...(added.get(k) ?? []), t]);
  }
  for (const [k, gone] of removed) {
    const now = added.get(k);
    if (!now) continue;
    gone.sort((x, y) => x.loc.line - y.loc.line);
    now.sort((x, y) => x.loc.line - y.loc.line);
    for (let i = 0; i < Math.min(gone.length, now.length); i++) {
      // in the same place is not enough: a test deleted and an unrelated one added there is
      // what this is meant to catch. They must also call mostly the same things.
      if (!similarCalls(gone[i]!, now[i]!)) continue;
      take(pool, gone[i]!, now[i]!, 'position');
    }
  }
}

export const toMatching = (pool: Pool): Matching => ({
  pairs: pool.pairs,
  removed: pool.removed,
  added: pool.added,
});

/**
 * Decide which tests of one file are the same test before and after, so a rename is not a
 * removal: the same id, then the same body, then a similar name, then mostly the same
 * words, then a rewrite. Matching is one-to-one. Whatever is left over is removed or added.
 */
export function matchTests(
  before: readonly TestCase[],
  after: readonly TestCase[],
  nameThreshold = DEFAULT_NAME_THRESHOLD,
): Matching {
  const pool = createPool(before, after);
  pairById(pool);
  pairByBody(pool);
  pairByName(pool, nameThreshold);
  pairByWords(pool);
  pairByRewrite(pool);
  return toMatching(pool);
}
