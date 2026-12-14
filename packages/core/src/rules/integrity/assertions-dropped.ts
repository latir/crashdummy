import type { MatcherUse } from '../../types.js';
import type { IntegrityRule } from './types.js';
import { gateFinding } from './finding.js';
import { isDisabling } from './modifier-added.js';

/** What an assertion is: the matcher, its polarity and what it checks. */
const shape = (m: MatcherUse): string => `${m.name}|${m.negated ? 'not' : ''}|${m.subject ?? ''}`;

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
    for (const t of [...ctx.added, ...ctx.positioned]) t.matchers.forEach(gain);
    for (const p of ctx.pairs) dropped(p.after.matchers, p.before.matchers).forEach(gain);
    for (const { before, after } of ctx.pairs) {
      if (isDisabling(after)) continue;
      const was = before.matchers.length;
      const now = after.matchers.length;
      if (now >= was) continue;
      // a new check on the same thing, at least as strong, replaces the old one(s)
      const newHere = dropped(after.matchers, before.matchers);
      const replaced = (m: MatcherUse): boolean =>
        m.subject !== undefined &&
        newHere.some(
          (a) => a.subject === m.subject && a.strength >= m.strength && a.negated === m.negated,
        );
      const lost = dropped(before.matchers, after.matchers).filter(
        (m) => !replaced(m) && (gained.get(shape(m)) ?? 0) === 0,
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
