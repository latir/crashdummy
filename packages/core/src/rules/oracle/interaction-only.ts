import { child, children, isFunction, isNode, str, unwrap, type AstNode } from '@crashdummy/shared';
import { oracleFinding, isDisabled } from './finding.js';
import type { OracleRule } from './types.js';

// Only "was it called" and "how many times". `toHaveBeenCalledWith(x)` pins what the code handed
// to a collaborator, which is how a test sees output that leaves through a port (a logger, a
// sender, an exit function), and `toHaveReturnedWith(x)` checks the value that came back. Neither
// is here.
const INTERACTION =
  /^(toHaveBeenCalled(Times|Once)?|toBeCalled(Times|Once)?|toHaveReturned(Times)?|toReturn(Times)?)$/;

const NO_CALL = /^(toHaveBeenCalled|toBeCalled)$/;

/** The name a chain of calls and property reads starts from: `vi` in `vi.fn().mockReturnValue(1)`. */
function chainRoot(node: AstNode): AstNode | undefined {
  let n: AstNode | undefined = unwrap(node);
  for (let guard = 0; n && guard < 50; guard++) {
    if (n.type === 'CallExpression') n = child(n, 'callee');
    else if (n.type === 'MemberExpression') n = child(n, 'object');
    else if (n.type === 'AwaitExpression') n = child(n, 'argument');
    else return n;
    n = n ? unwrap(n) : undefined;
  }
  return undefined;
}

/** The names a binding pattern introduces: `r`, `{ a, b: c }`, `[x, ...rest]`. */
function namesOf(pattern: AstNode | undefined, out: string[] = []): string[] {
  if (!pattern) return out;
  if (pattern.type === 'Identifier') {
    const name = str(pattern, 'name');
    if (name) out.push(name);
  } else if (pattern.type === 'AssignmentPattern') namesOf(child(pattern, 'left'), out);
  else if (pattern.type === 'RestElement') namesOf(child(pattern, 'argument'), out);
  else if (pattern.type === 'ArrayPattern') {
    for (const el of children(pattern, 'elements')) namesOf(el, out);
  } else if (pattern.type === 'ObjectPattern') {
    for (const prop of children(pattern, 'properties')) {
      namesOf(prop.type === 'Property' ? child(prop, 'value') : prop, out);
    }
  }
  return out;
}

/** Whether any of `names` is read anywhere under `node`, apart from the declaration `skip`. */
function isRead(node: AstNode, names: ReadonlySet<string>, skip: AstNode | undefined): boolean {
  if (node === skip) return false;
  if (node.type === 'Identifier' && names.has(str(node, 'name') ?? '')) return true;
  for (const value of Object.values(node)) {
    const kids = Array.isArray(value) ? value : [value];
    for (const k of kids) if (isNode(k) && isRead(k, names, skip)) return true;
  }
  return false;
}

/**
 * A call whose result is stored and never used: `const r = f()` where `r` is not read again. A
 * result that is used (`const user = userEvent.setup(); await user.click(...)`) is the code under
 * test being driven, so a test that then checks only a call is checking how it behaved. Functions
 * inside the test are not looked into: nothing says they run. `mocks` are the names the mocking
 * library goes by (`vi`, `jest`, or what it was imported as); `body` is the test body, where a
 * later read of the name would be.
 */
function capturesResult(node: AstNode, mocks: ReadonlySet<string>, body: AstNode): boolean {
  if (node.type === 'VariableDeclarator') {
    const init = child(node, 'init');
    const value = init ? unwrap(init) : undefined;
    const inner =
      value?.type === 'AwaitExpression' ? unwrap(child(value, 'argument') ?? value) : value;
    if (inner?.type === 'CallExpression') {
      // creating or configuring a mock is not calling the code under test: follow the whole
      // chain (`vi.fn().mockResolvedValue(x)`) back to what it starts from
      const root = chainRoot(inner);
      if (root?.type === 'Identifier' && mocks.has(str(root, 'name') ?? '')) return false;
      const id = child(node, 'id');
      const names = new Set(namesOf(id));
      return names.size > 0 && !isRead(body, names, id);
    }
  }
  for (const value of Object.values(node)) {
    const kids = Array.isArray(value) ? value : [value];
    for (const k of kids) {
      if (isNode(k) && !isFunction(k) && capturesResult(k, mocks, body)) return true;
    }
  }
  return false;
}

/**
 * Every assertion only checks that something was called. That is fine for code that returns
 * nothing, so the rule stays quiet when the test never captures a result.
 */
export const interactionOnly: OracleRule = {
  id: 'oracle/interaction-only',
  layer: 'oracle',
  meta: {
    evidence: 'moderate',
    summary: 'Every assertion only checks that a function was called, not what came out.',
    penalty: 6,
    cap: 18,
    gate: false,
    severity: 'warn',
  },
  create(ctx) {
    const mocks = new Set(['vi', 'jest']);
    return {
      visitor: {
        // `import { vi as mocks } from 'vitest'`: the library under another name
        ImportDeclaration(node) {
          const from = str(child(node, 'source') ?? node, 'value');
          if (from !== 'vitest' && from !== '@jest/globals') return;
          for (const spec of children(node, 'specifiers')) {
            const imported = child(spec, 'imported');
            const local = child(spec, 'local');
            const name = imported ? (str(imported, 'name') ?? str(imported, 'value')) : undefined;
            if ((name === 'vi' || name === 'jest') && local) mocks.add(str(local, 'name') ?? '');
          }
        },
      },
      finish() {
        const findings = [];
        for (const test of ctx.facts()) {
          if (isDisabled(test.modifier) || test.assertions.length === 0) continue;
          if (!test.assertions.every((a) => INTERACTION.test(a.canonical))) continue;
          // `not.toHaveBeenCalled()` says nothing was sent: the absence is the behaviour. Counts
          // and arguments are different: `not.toHaveBeenCalledTimes(2)` passes when calls happened.
          if (test.assertions.some((a) => a.negated && NO_CALL.test(a.canonical))) continue;
          if (!test.body || !capturesResult(test.body, mocks, test.body)) continue;
          findings.push(
            oracleFinding(interactionOnly, ctx.file, {
              test: test.id,
              loc: test.assertions[0]!.loc,
              message: `test '${test.id}' only checks that functions were called, not the result it captured`,
              hint: 'Assert on the returned value as well as the calls.',
            }),
          );
        }
        return findings;
      },
    };
  },
};
