import { child, staticString, str, unwrap, type AstNode } from '@crashdummy/shared';
import { oracleFinding, isDisabled } from './finding.js';
import { SMOKE_TITLE } from './no-assertion.js';
import type { OracleRule } from './types.js';

/** Matchers that ask only whether a value is truthy. */
const TRUTHY = new Set(['toBeTruthy', 'assert.ok']);
const COMPARISONS = new Set(['==', '===', '!=', '!==', '<', '<=', '>', '>=', 'instanceof', 'in']);
/** Calls that answer yes or no: `list.includes(x)`, `Array.isArray(x)`, `res.ok()`, `isReady()`. */
const BOOLEAN_CALL =
  /^(includes|some|every|startsWith|endsWith|test|has|hasOwn|hasOwnProperty|isArray|isInteger|isFinite|isNaN|isSafeInteger|ok|equals|matches|contains)$|^(is|has|can|should|was)[A-Z]|^(called|calledOnce|calledTwice|calledThrice)(With|WithExactly|WithMatch)?$|^(neverCalledWith|calledBefore|calledAfter|threw|returned|alwaysCalledWith)$|(Visible|InScope)(In|For)?$/;
/** Properties that hold a yes or no: `result.success`, `res.ok`, `item.isActive`. */
const BOOLEAN_PROP =
  /^(ok|success|succeeded|passed|valid|enabled|disabled|done|exists|connected|visible|hidden|checked|selected|empty)$|^(is|has|can|should|was)[A-Z]/;

/** The query calls that look up one specific thing: `getByText`, `queryAllByRole`, `locator`, ... */
const QUERY_NAME =
  /^((get|query|find)(All)?By\w+|querySelector(All)?|find|locator|attributes|getAttribute)$/;

/**
 * A query for one specific thing on a page: `screen.getByText('x')`, `wrapper.find('select')`,
 * `el.querySelector('[data-x]')`, an attribute read. The query already carries what is being
 * checked for, so asking whether it found something is the check. Only the query's own result
 * counts, read from the syntax: `getByTestId('total').textContent`, `.textContent.trim()` and
 * `Number(getByTestId('total').textContent)` ask about something else.
 */
export function isPresenceQuery(node: AstNode | undefined): boolean {
  if (!node) return false;
  let n = unwrap(node);
  if (n.type === 'AwaitExpression') {
    const arg = child(n, 'argument');
    if (!arg) return false;
    n = unwrap(arg);
  }
  if (n.type !== 'CallExpression') return false;
  const callee = child(n, 'callee');
  const c = callee ? unwrap(callee) : undefined;
  const name =
    c?.type === 'Identifier'
      ? str(c, 'name')
      : c?.type === 'MemberExpression' && c['computed'] !== true
        ? str(child(c, 'property') ?? c, 'name')
        : undefined;
  return QUERY_NAME.test(name ?? '');
}

/**
 * A title that says existence is the behaviour: "is defined on construction", "includes all
 * expected keys", "carries a brand Icon", "exposes the entries". Checking that the thing exists is
 * then the whole claim, as it is for a smoke test ("renders without error").
 */
const EXISTENCE_CLAIM =
  /\b(is|are)\s+(defined|present)\b|\bexists?\b|\b(has|have|carries|carry|includes?|contains?)\s+(all|every|each|its|their)\b|\b(carries|carry|includes?|contains?)\s+an?\b|\bexposes?\b/i;
/** `computes the total when a discount exists`: the existence is a condition, not the claim. */
const CONDITION = /\b(when|if|unless|while|once|after|before|until|whether)\b/i;
/**
 * A title that says existence is the point: `is defined on construction`, `includes all
 * expected keys`, `exposes the entries`. A claim about a value (`has a custom temperature`) or a
 * condition (`... when a discount exists`) is not one.
 */
export const isExistenceTitle = (title: string): boolean => {
  const m = EXISTENCE_CLAIM.exec(title);
  return m !== null && !CONDITION.test(title.slice(0, m.index));
};

/**
 * `expect(lookup(x)).toBeDefined()`, `expect(find(x)).not.toBeNull()`: asking whether a call
 * returned something rather than nothing is the check, the way a page query is. A value kept in
 * a variable and then only checked for existing (`const service = new X(); expect(service)...`)
 * is not: the test made it and never looked at it.
 */
function isLookupResult(a: {
  canonical: string;
  negated: boolean;
  subject: AstNode | undefined;
}): boolean {
  const existence =
    (a.canonical === 'toBeDefined' && !a.negated) ||
    (a.negated && (a.canonical === 'toBeNull' || a.canonical === 'toBeUndefined'));
  if (!existence || !a.subject) return false;

  let n = unwrap(a.subject);
  if (n.type === 'AwaitExpression') {
    const arg = child(n, 'argument');
    if (!arg) return false;
    n = unwrap(arg);
  }
  // `new Service(...)` always gives something back, whatever the constructor did with its options
  if (n.type !== 'CallExpression') return false;
  const callee = child(n, 'callee');
  const c = callee ? unwrap(callee) : undefined;
  // a conversion always gives something back too: `Number(x)` is `NaN` rather than missing
  if (c?.type === 'Identifier' && CONVERSIONS.has(str(c, 'name') ?? '')) return false;
  // `Promise.resolve(x)`, also written `Promise['resolve'](x)`, asks nothing about `x`
  const object = c?.type === 'MemberExpression' ? child(c, 'object') : undefined;
  const property = c?.type === 'MemberExpression' ? child(c, 'property') : undefined;
  // a computed key is the string it holds, never the name of a variable that holds it
  const method = !property
    ? undefined
    : c?.['computed'] === true
      ? staticString(property)
      : str(property, 'name');
  // a string or array method that always gives a value back: `.textContent.trim()` is a string
  // even for blank text, so asking whether it exists asks nothing
  if (method !== undefined && TRANSFORMS.has(method)) return false;
  return !(object && str(unwrap(object), 'name') === 'Promise' && method === 'resolve');
}

/** Methods that transform a value and always give one back, whatever they are given. */
const TRANSFORMS = new Set([
  'trim',
  'trimStart',
  'trimEnd',
  'toLowerCase',
  'toUpperCase',
  'toLocaleLowerCase',
  'toLocaleUpperCase',
  'toString',
  'toFixed',
  'toPrecision',
  'normalize',
  'padStart',
  'padEnd',
  'repeat',
  'replace',
  'replaceAll',
  'slice',
  'substring',
  'split',
  'concat',
  'join',
  'map',
  'filter',
]);

/** Calls that turn a value into another and never give back nothing. */
const CONVERSIONS = new Set([
  'Number',
  'String',
  'Boolean',
  'BigInt',
  'Symbol',
  'Object',
  'Array',
  'parseInt',
  'parseFloat',
]);

/** The test's own title: the id after its `describe` names, if it has any, without a ` #2`. */
const titleOf = (id: string): string => {
  const i = id.lastIndexOf(' > ');
  return (i < 0 ? id : id.slice(i + 3)).replace(/ #\d+$/, '');
};

/**
 * The value is a yes or no, so asking whether it is truthy is the whole check:
 * `assert.ok(list.includes(x))`, `assert(result.success)`, `expect(a > b).toBeTruthy()`.
 */
export function isBooleanValued(node: AstNode | undefined): boolean {
  if (!node) return false;
  const n = unwrap(node);
  switch (n.type) {
    case 'BinaryExpression':
      return COMPARISONS.has(str(n, 'operator') ?? '');
    case 'UnaryExpression':
      return str(n, 'operator') === '!';
    case 'LogicalExpression': {
      const op = str(n, 'operator');
      const left = isBooleanValued(child(n, 'left'));
      const right = isBooleanValued(child(n, 'right'));
      if (op === '&&') return right;
      return op === '||' && left && right;
    }
    case 'CallExpression': {
      const callee = child(n, 'callee');
      const c = callee ? unwrap(callee) : undefined;
      if (!c) return false;
      const prop = c.type === 'MemberExpression' ? child(c, 'property') : c;
      return BOOLEAN_CALL.test((prop && str(prop, 'name')) ?? '');
    }
    case 'Identifier':
      // `const ok = ...; assert.ok(ok)`: a name that reads as a yes or no
      return BOOLEAN_PROP.test(str(n, 'name') ?? '');
    case 'MemberExpression': {
      if (n['computed'] === true) return false;
      const prop = child(n, 'property');
      return BOOLEAN_PROP.test((prop && str(prop, 'name')) ?? '');
    }
    default:
      return false;
  }
}

/**
 * A value is only checked for existing (`toBeTruthy`, `toBeDefined`, `not.toBeNull`,
 * `expect.anything()`), and nothing in the test checks what any value actually is. One assertion
 * that does, on any value, excuses the test: the existence checks are then guards. So does a
 * truthiness check on a value that is already a yes or no, and a helper the rule cannot see into.
 * One finding per test.
 *
 * Warning severity until precision is measured on the corpus.
 */
export const weakMatcher: OracleRule = {
  id: 'oracle/weak-matcher',
  layer: 'oracle',
  meta: {
    evidence: 'moderate',
    summary: 'A value is only checked for existing, not for what it is.',
    penalty: 5,
    cap: 15,
    gate: false,
    severity: 'warn',
  },
  create(ctx) {
    return {
      finish() {
        const findings = [];
        for (const test of ctx.facts()) {
          if (isDisabled(test.modifier)) continue;
          const title = titleOf(test.id);
          if (SMOKE_TITLE.test(title) || isExistenceTitle(title)) continue;
          // One real check is enough: the existence checks are guards for it.
          const checksAValue = test.assertions.some(
            (a) =>
              a.strength > 1 ||
              a.custom ||
              (a.strength === 1 && isPresenceQuery(a.subject)) ||
              (TRUTHY.has(a.canonical) && !a.negated && isBooleanValued(a.subject)) ||
              isLookupResult(a),
          );
          if (checksAValue) continue;
          const weak = test.assertions.find((a) => a.strength === 1);
          if (!weak) continue;
          findings.push(
            oracleFinding(weakMatcher, ctx.file, {
              test: test.id,
              loc: weak.loc,
              message: `test '${test.id}' only checks that ${weak.subjectText ?? 'a value'} exists (${weak.negated ? 'not.' : ''}${weak.matcher})`,
              hint: 'Assert the expected value, for example `toEqual(...)` or `toBe(...)`.',
            }),
          );
        }
        return findings;
      },
    };
  },
};
