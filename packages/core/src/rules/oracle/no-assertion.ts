import { isFunction, isNode, type AstNode, type ParsedComment } from '@crashdummy/shared';
import { isDeferringCall } from '../../parse/summary.js';
import { oracleFinding, isDisabled } from './finding.js';
import type { OracleRule } from './types.js';

/**
 * A title that says the point is that nothing goes wrong: "does not throw", "doesn't crash",
 * "without error", "gracefully", "is safe", "is a no-op". Such a test is a smoke test on purpose,
 * and failing it means the call threw, so it is not a test that checks nothing.
 */
export const SMOKE_TITLE =
  /\b(does|do|should|must|will)?\s*(not|never|n't)\s+(throw|crash|error|blow up|fail|reject)|\bdoesn't\s+(throw|crash|error|fail)|\bwithout\s+(throwing|crashing|errors?|failing|rejecting)|\bgraceful(ly)?\b|\b(is|are)\s+safe\b|\b(is|are)\s+(a\s+)?no-?ops?\b/i;

/**
 * A comment inside the test body that says the same thing: "Should not throw", "won't crash". The
 * title is not the only place a smoke test states its purpose. Kept apart from `SMOKE_TITLE`, and not
 * used by `oracle/weak-matcher`.
 */
export const SMOKE_COMMENT =
  /\b(?:(?:does|do|should|must|will|shall)\s+(?:not|never)|(?:does|do|should|must|wo)n't)\s+(?:throw|crash|error|reject|blow up)\b|\bwithout\s+(?:throwing|crashing|rejecting)\b/i;

/** The test's own title: the id after its `describe` names, if it has any. */
const titleOf = (id: string): string => {
  const i = id.lastIndexOf(' > ');
  return i < 0 ? id : id.slice(i + 3);
};

/**
 * The nested functions in a test that do not run with it: any function not handed to a call, such
 * as `const unused = () => { ... }`, and a callback stored by a mock factory or implementation
 * (`vi.fn(() => ...)`), which runs only if something calls the mock. A callback passed to any
 * other call (`it.each(...)`, `run(() => ...)`) may run, so its comments still count.
 */
const unrunRanges = (fn: AstNode): Array<readonly [number, number]> => {
  const out: Array<readonly [number, number]> = [];
  const visit = (node: AstNode, parent: AstNode | undefined): void => {
    const stored = parent?.type === 'CallExpression' && isDeferringCall(parent);
    if (
      node !== fn &&
      isFunction(node) &&
      (stored || (parent?.type !== 'CallExpression' && parent?.type !== 'NewExpression'))
    ) {
      out.push([node.start, node.end]);
      return;
    }
    for (const key in node) {
      if (key === 'type' || key === 'start' || key === 'end') continue;
      const value = node[key];
      if (Array.isArray(value)) {
        for (const item of value) if (isNode(item)) visit(item, node);
      } else if (isNode(value)) {
        visit(value, node);
      }
    }
  };
  visit(fn, undefined);
  return out;
};

/** Whether a comment inside the test's own function, and outside any function that does not run, says the test is a smoke test. */
const smokeComment = (comments: readonly ParsedComment[], fn: AstNode | undefined): boolean => {
  if (fn === undefined) return false;
  const unrun = unrunRanges(fn);
  return comments.some(
    (c) =>
      c.start >= fn.start &&
      c.end <= fn.end &&
      !unrun.some(([s, e]) => c.start >= s && c.end <= e) &&
      SMOKE_COMMENT.test(c.value),
  );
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
              // a test that throws on a bad result checks something, just not with an assertion
              !t.throws &&
              !SMOKE_TITLE.test(titleOf(t.id)) &&
              !smokeComment(ctx.comments(), t.fn),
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
