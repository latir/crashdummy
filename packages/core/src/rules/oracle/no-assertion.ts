import { oracleFinding, isDisabled } from './finding.js';
import type { OracleRule } from './types.js';

/**
 * A title that says the point is that nothing goes wrong: "does not throw", "doesn't crash",
 * "without error", "gracefully", "is safe", "is a no-op". Such a test is a smoke test on purpose,
 * and failing it means the call threw, so it is not a test that checks nothing.
 */
export const SMOKE_TITLE =
  /\b(does|do|should|must|will)?\s*(not|never|n't)\s+(throw|crash|error|blow up|fail|reject)|\bdoesn't\s+(throw|crash|error|fail)|\bwithout\s+(throwing|crashing|errors?|failing|rejecting)|\bgraceful(ly)?\b|\b(is|are)\s+safe\b|\b(is|are)\s+(a\s+)?no-?ops?\b/i;

/** The test's own title: the id after its `describe` names, if it has any. */
const titleOf = (id: string): string => {
  const i = id.lastIndexOf(' > ');
  return i < 0 ? id : id.slice(i + 3);
};

/**
 * A test that runs code but checks nothing passes whatever the code does. Assertions inside local
 * helpers the test calls count, up to three levels deep. A helper imported from another file cannot be
 * followed: it counts when it is named `expectX` or `assertX`, and otherwise its name has to be
 * listed in `assertFunctionNames`.
 */
export const noAssertion: OracleRule = {
  id: 'oracle/no-assertion',
  layer: 'oracle',
  meta: {
    evidence: 'strong',
    summary: 'A test has no assertion, so it cannot fail when the code is wrong.',
    penalty: 15,
    cap: 30,
    gate: true,
    severity: 'error',
  },
  create(ctx) {
    return {
      finish: () =>
        ctx
          .facts()
          .filter(
            (t) =>
              !isDisabled(t.modifier) &&
              t.assertions.length === 0 &&
              !SMOKE_TITLE.test(titleOf(t.id)),
          )
          .map((t) =>
            oracleFinding(noAssertion, ctx.file, {
              test: t.id,
              loc: t.loc,
              message: `test '${t.id}' has no assertion`,
              hint: 'Assert on the result. If a helper imported from another file asserts, name it `expectX` / `assertX` or add its name to `assertFunctionNames`.',
            }),
          ),
    };
  },
};
