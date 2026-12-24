import type { MatcherUse } from '../../types.js';
import type { IntegrityRule } from './types.js';
import { gateFinding } from './finding.js';
import { isDisabling } from './modifier-added.js';

/** What an assertion is: the matcher, its polarity, its arguments and what it checks. */
const shape = (m: MatcherUse): string =>
  `${m.name}|${m.negated ? 'not' : ''}|${m.subjectKey ?? ''}|${m.argsKey ?? ''}`;

/**
 * Does `a` check at least what `m` did, on the same value? Only when that is known: the same
 * lattice chain, at the same place or stronger (a lower rank), or a check of what the value is
 * (`toEqual(...)`) in place of one that only asked whether it exists (`toBeDefined()`).
 * Equal strengths in different chains are not comparable: `toHaveLength(2)` does not check what
 * `toHaveProperty('id')` did.
 */
function covers(a: MatcherUse, m: MatcherUse): boolean {
  if (m.subjectKey === undefined || a.subjectKey !== m.subjectKey) return false;
  if (a.negated !== m.negated) return false;
  if (!m.negated && m.strength === 1 && a.strength >= 3) return true;
  return (
    a.chain !== undefined &&
    a.chain === m.chain &&
    a.rank !== undefined &&
    m.rank !== undefined &&
    a.rank <= m.rank
  );
}

/**
 * Is this check told apart from others for certain? Not when it has no recorded subject (two
 * supertest `.expect(200)` on different requests look alike), nor when it was found in a helper,
 * whose subject is the helper's parameter: `expectValid(render('c'))` and
 * `expectValid(render('d'))` would look alike.
 */
const identified = (m: MatcherUse): boolean => m.subjectKey !== undefined && !m.viaHelper;

/**
 * A copy is the same check at the same moment: `expect(store.status).toBe('ready')` before and
 * after `await store.refresh()` are two checks.
 */
const copyKey = (m: MatcherUse): string => `${shape(m)}|${m.step ?? 0}`;

/** How many different checks there are: exact copies of an identified check count once. */
const distinct = (ms: readonly MatcherUse[]): number =>
  new Set(ms.filter(identified).map(copyKey)).size + ms.filter((m) => !identified(m)).length;

/** The assertions of `before` that `after` no longer has, identical ones cancelling out. */
function dropped(before: readonly MatcherUse[], after: readonly MatcherUse[]): MatcherUse[] {
  const rest = [...after];
  const out: MatcherUse[] = [];
  for (const b of before) {
    const i = rest.findIndex((a) => shape(a) === shape(b));
    if (i >= 0) rest.splice(i, 1);
    else out.push(b);
  }
  return out;
}

/**
 * A test that still exists checks fewer things than before. The count is only ever used to detect
 * a drop; adding assertions is never rewarded.
 *
 * A test that was just skipped or turned into a todo is reported by `modifier-added`, so it is not
 * reported twice.
 *
 * An assertion that is gone from one test is not lost if the same check on the same thing now sits
 * in another test of the file (the test was split, or the check moved), or if the test has a
 * stronger check on the same thing (several checks became one). Only what is lost for good counts.
 */
export const assertionsDropped: IntegrityRule = {
  id: 'integrity/assertions-dropped',
  layer: 'integrity',
  side: 'after',
  meta: {
    evidence: 'strong',
    summary: 'A test that still exists has fewer assertions than before.',
  },
  check(ctx) {
    const findings = [];
    // what the other tests of the file gained: everything an added or rewritten test checks, and
    // what a matched test checks now that it did not before
    const gained = new Map<string, number>();
    const gain = (m: MatcherUse): void =>
      void gained.set(shape(m), (gained.get(shape(m)) ?? 0) + 1);
    // a check that moved into a skipped test no longer runs, so it was not kept
    for (const t of [...ctx.added, ...ctx.positioned]) {
      if (!isDisabling(t)) t.matchers.forEach(gain);
    }
    for (const p of ctx.pairs) {
      if (!isDisabling(p.after)) dropped(p.after.matchers, p.before.matchers).forEach(gain);
    }
    for (const { before, after } of ctx.pairs) {
      if (isDisabling(after)) continue;
      const was = before.matchers.length;
      const now = after.matchers.length;
      // the same check written twice is one check: dropping a copy is not a drop, and a copy is
      // not lost while the test still has the check
      if (distinct(after.matchers) >= distinct(before.matchers)) continue;
      const kept = new Set(after.matchers.filter(identified).map(copyKey));
      const copy = (m: MatcherUse): boolean => identified(m) && kept.has(copyKey(m));
      // a new check on the same thing that covers the old one replaces it
      const newHere = dropped(after.matchers, before.matchers);
      const replaced = (m: MatcherUse): boolean => newHere.some((a) => covers(a, m));
      // only a check whose subject is known can be recognised elsewhere: two supertest
      // `.expect(200)` on different requests look alike
      const moved = (m: MatcherUse): boolean =>
        m.subjectKey !== undefined && (gained.get(shape(m)) ?? 0) > 0;
      const lost = dropped(before.matchers, after.matchers).filter(
        (m) => !copy(m) && !replaced(m) && !moved(m),
      );
      if (lost.length === 0) continue;
      findings.push(
        gateFinding(this.id, ctx.file, {
          loc: after.loc,
          test: after.id,
          message: `test '${after.id}' has ${now} assertion${now === 1 ? '' : 's'}, it had ${was}`,
          hint: 'Restore the removed assertions. If dropping them is intended, add `// crashdummy-allow integrity/assertions-dropped: <reason>` above the test.',
        }),
      );
    }
    return findings;
  },
};
