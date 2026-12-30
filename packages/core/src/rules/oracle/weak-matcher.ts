import {
  child,
  children,
  isFunction,
  staticString,
  str,
  unwrap,
  type AstNode,
} from '@crashdummy/shared';
import type { ValueOf } from '../../parse/facts.js';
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
  /^(ok|success|succeeded|passed|valid|allowed|denied|blocked|rejected|accepted|approved|granted|expired|completed|failed|enabled|disabled|done|exists|connected|visible|hidden|checked|selected|empty)$|^(is|has|can|should|was)[A-Z]/;

/** The query calls that look up one specific thing: `getByText`, `queryAllByRole`, `locator`, ... */
const QUERY_NAME =
  /^((get|query|find)(All)?By\w+|querySelector(All)?|find|locator|attributes|getAttribute)$/;
/** Testing Library's `getBy*` (throws on a miss) and `findBy*` (rejects once awaited). */
const LIBRARY_LOOKUP = /^(get|find)(All)?By\w+$/;
/** `findBy*` and `findAllBy*` return a promise, so they look something up only when awaited. */
const ASYNC_QUERY = /^find(All)?By\w+$/;
/** Playwright's predicates: a promise, so the yes or no is there only once it is awaited. */
const ASYNC_PREDICATE = /^(isVisible|isHidden|isEnabled|isDisabled|isChecked|isEditable)$/;

/** What a check reads beyond its own matcher. */
interface Reading {
  /** The file imports from a `@testing-library/*` module. */
  library: boolean;
  /** `.resolves` (or `.eventually`): the subject is the value a promise settles to. */
  resolves: boolean;
}

/**
 * A call that is Testing Library's: `screen.getByX`, `within(el).getByX`, or a bare `getByX` in a
 * file that imports Testing Library (directly, or a `render()` destructured from it). Playwright's
 * `page.getByRole` is none of these, and returns a locator that never misses.
 */
function isLibraryCall(callee: AstNode, library: boolean): boolean {
  if (callee.type === 'Identifier') return library;
  if (callee.type !== 'MemberExpression') return false;
  const object = child(callee, 'object');
  const o = object ? unwrap(object) : undefined;
  if (o?.type === 'Identifier') return str(o, 'name') === 'screen';
  if (o?.type !== 'CallExpression') return false;
  const inner = child(o, 'callee');
  const from = inner ? str(unwrap(inner), 'name') : undefined;
  // `render(ui).getByRole(...)`, in a file that renders with Testing Library
  return from === 'within' || (library && from === 'render');
}

/**
 * A query for one specific thing on a page: `screen.getByText('x')`, `wrapper.find('select')`,
 * `el.querySelector('[data-x]')`, an attribute read. The query already carries what is being
 * checked for, so asking whether it found something is the check. Only the query's own result
 * counts, read from the syntax: `getByTestId('total').textContent`, `.textContent.trim()` and
 * `Number(getByTestId('total').textContent)` ask about something else.
 */
export function isPresenceQuery(node: AstNode | undefined, reading: Reading): boolean {
  if (!node) return false;
  let n = unwrap(node);
  let awaited = reading.resolves;
  if (n.type === 'AwaitExpression') {
    const arg = child(n, 'argument');
    if (!arg) return false;
    n = unwrap(arg);
    awaited = true;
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
  if (!QUERY_NAME.test(name ?? '')) return false;
  if (LIBRARY_LOOKUP.test(name ?? '') && !(c && isLibraryCall(c, reading.library))) return false;
  // `findBy*` gives a promise: what the check sees is the promise, unless it is awaited
  return awaited || !ASYNC_QUERY.test(name ?? '');
}

/**
 * What a lookup gives back when nothing matches: `null` (`queryByRole`, `querySelector`, `closest`,
 * `getElementById`, `.match(re)`), `undefined` (`.find(fn)`), or `throws` (`getBy*`, which throws,
 * and `findBy*` once awaited, which rejects). A check only proves something when it fails on the
 * miss value the lookup gives back.
 */
type Miss = 'null' | 'undefined' | 'either' | 'throws';

/** Whether a `?.` anywhere along the chain can cut it short, giving `undefined`. */
function isOptionalChain(node: AstNode): boolean {
  let n: AstNode | undefined = node;
  while (n) {
    if (n['optional'] === true) return true;
    n = child(n, 'callee') ?? child(n, 'object') ?? child(n, 'expression');
  }
  return false;
}

/** The miss value of a lookup call, possibly awaited. Undefined when the call is not a lookup. */
function lookupMiss(node: AstNode, reading: Reading): Miss | undefined {
  const miss = plainMiss(node, reading);
  if (miss === undefined || !isOptionalChain(node)) return miss;
  // cut short it gives `undefined`, next to what the lookup itself gives back
  return miss === 'null' ? 'either' : 'undefined';
}

function plainMiss(node: AstNode, reading: Reading): Miss | undefined {
  let n = unwrap(node);
  let awaited = reading.resolves;
  if (n.type === 'AwaitExpression') {
    const arg = child(n, 'argument');
    if (!arg) return undefined;
    n = unwrap(arg);
    awaited = true;
  }
  if (n.type !== 'CallExpression') return undefined;
  const c = unwrap(child(n, 'callee')!);
  const args = children(n, 'arguments');
  const arg = args[0] ? unwrap(args[0]) : undefined;
  // Testing Library's getBy* throws on a miss, and findBy* rejects once awaited
  const libraryMiss = (name: string): Miss | undefined => {
    if (!isLibraryCall(c, reading.library)) return undefined;
    return name.startsWith('find') && !awaited ? undefined : 'throws';
  };
  if (c.type === 'Identifier') {
    const name = str(c, 'name') ?? '';
    if (LIBRARY_LOOKUP.test(name)) return libraryMiss(name);
    if (/^queryBy\w+$|^(querySelector|getElementById|closest)$/.test(name)) return 'null';
    return undefined;
  }
  if (c.type !== 'MemberExpression' || c['computed'] === true) return undefined;
  const name = str(child(c, 'property') ?? c, 'name') ?? '';
  if (LIBRARY_LOOKUP.test(name)) return libraryMiss(name);
  if (/^queryBy\w+$|^(querySelector|getElementById|closest)$/.test(name)) return 'null';
  if (name === 'find') return arg !== undefined && isFunction(arg) ? 'undefined' : undefined;
  if (name === 'match') return arg?.type === 'Literal' && 'regex' in arg ? 'null' : undefined;
  return undefined;
}

/**
 * Whether a matcher fails on the value a lookup gives back when nothing matches. `toBeDefined`
 * passes on `null` and `not.toBeNull` passes on `undefined`, so neither checks the other miss.
 */
function rejectsMiss(
  a: { matcher: string; canonical: string; negated: boolean },
  miss: Miss,
): boolean {
  if (miss === 'throws') return true;
  // chai's `.to.exist` fails on `null` and `undefined` alike, unlike Jest's `toBeDefined`
  if (a.matcher === 'chai.exist' && !a.negated) return true;
  if ((a.canonical === 'toBeTruthy' || a.canonical === 'assert.ok') && !a.negated) return true;
  // `not.toBeFalsy()` passes only a value that is set, as `toBeTruthy()` does
  if (a.canonical === 'toBeFalsy' && a.negated) return true;
  if (a.canonical === 'toBeDefined' && !a.negated) return miss === 'undefined';
  if (a.canonical === 'toBeNull' && a.negated) return miss === 'null';
  if (a.canonical === 'toBeUndefined' && a.negated) return miss === 'undefined';
  return false;
}

type Values = (name: string) => readonly ValueOf[] | undefined;

/**
 * The miss value of every value a checked variable holds, when each one is a lookup that can come
 * back empty: `const region = screen.getByRole('region'); expect(region).toBeTruthy()`. One plain
 * value means the variable may hold something the test never looked up.
 */
function lookupMisses(a: AssertionLike): Miss[] | undefined {
  const subject = a.subject ? unwrap(a.subject) : undefined;
  if (subject?.type !== 'Identifier') return undefined;
  const values = a.valuesOf(str(subject, 'name') ?? '');
  if (!values || values.length === 0) return undefined;
  const misses: Miss[] = [];
  for (const v of values) {
    const miss = lookupMiss(v.node, a);
    if (miss === undefined) return undefined;
    misses.push(miss);
  }
  return misses;
}

/** A variable whose every value is a lookup, and the matcher rejects each one's miss value. */
function isLookupVariable(a: AssertionLike): boolean {
  const misses = lookupMisses(a);
  return misses !== undefined && misses.every((m) => rejectsMiss(a, m));
}

/**
 * A query that can come back empty is checked only by a matcher that rejects its miss value. Any
 * other query (`wrapper.find`, `locator`) is one the matcher can only pass or fail on the query
 * itself, which is what it asks about.
 */
function presenceChecks(a: AssertionLike): boolean {
  const miss = lookupMiss(a.subject!, a);
  return miss === undefined || rejectsMiss(a, miss);
}

/** The parts of an assertion that the lookup checks read. */
interface AssertionLike extends Reading {
  matcher: string;
  canonical: string;
  negated: boolean;
  subject: AstNode | undefined;
  valuesOf: Values;
}

/**
 * A title that says existence is the behaviour: "is defined on construction", "includes all
 * expected keys", "carries a brand Icon". Checking that the thing exists is then the whole claim,
 * as it is for a smoke test ("renders without error").
 */
const EXISTENCE_CLAIM =
  // `is exported` and `is available` only at the end: `report is exported as CSV` claims a format
  /\b(is|are)\s+(defined|present)\b|\b(is|are)\s+(exported|available)\W*$|\bexists?\b|\b(has|have|carries|carry|includes?|contains?)\s+(all|every|each|its|their)\b|\b(carries|carry|includes?|contains?)\s+an?\b/i;
/** `computes the total when a discount exists`: the existence is a condition, not the claim. */
const CONDITION = /\b(when|if|unless|while|once|after|before|until|whether)\b/i;
/**
 * A title that says existence is the point: `is defined on construction`, `includes all
 * expected keys`, `carries a brand Icon`. A claim about a value (`has a custom temperature`) or a
 * condition (`... when a discount exists`) is not one.
 */
export const isExistenceTitle = (title: string): boolean => {
  const m = EXISTENCE_CLAIM.exec(title);
  return m !== null && !CONDITION.test(title.slice(0, m.index));
};

/**
 * A title that is only the generated smoke title: Angular's `should create`, Nest's
 * `should be defined`. The whole title must match, so `should create an order` is still checked.
 */
const GENERATED_TITLE =
  /^(?:should\s+)?(?:be\s+)?(?:creates?|created|defined|renders?|mounts?|compiles?)$/i;

/**
 * `expect(lookup(x)).toBeDefined()`, `expect(find(x)).not.toBeNull()`: asking whether a call
 * returned something rather than nothing is the check, the way a page query is. A value kept in
 * a variable and then only checked for existing (`const service = new X(); expect(service)...`)
 * is not: the test made it and never looked at it.
 */
function isLookupResult(a: AssertionLike): boolean {
  const existence =
    (a.canonical === 'toBeDefined' && !a.negated) ||
    (a.negated && (a.canonical === 'toBeNull' || a.canonical === 'toBeUndefined'));
  if (!existence || !a.subject) return false;
  // a lookup gives back its miss value when nothing matches: only a matcher that rejects it checks
  const miss = lookupMiss(a.subject, a);
  if (miss !== undefined) return rejectsMiss(a, miss);

  let n = unwrap(a.subject);
  let awaited = a.resolves;
  if (n.type === 'AwaitExpression') {
    const arg = child(n, 'argument');
    if (!arg) return false;
    n = unwrap(arg);
    awaited = true;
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
  // an unawaited `findBy*` is a promise, which exists whatever the page holds
  const name = c?.type === 'Identifier' ? str(c, 'name') : method;
  // Playwright's `page.getByRole` gives a locator even on an empty page
  if (c && LIBRARY_LOOKUP.test(name ?? '') && !isLibraryCall(c, a.library)) return false;
  if (!awaited && ASYNC_QUERY.test(name ?? '')) return false;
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

const boolLiteral = (n: AstNode): boolean =>
  n.type === 'Literal' && typeof n['value'] === 'boolean';

/** `items.filter(fn)`: its length is a yes or no, since `filter(fn).length` is `some(fn)`. */
function isFilterCall(node: AstNode): boolean {
  const n = unwrap(node);
  if (n.type !== 'CallExpression') return false;
  const callee = child(n, 'callee');
  const c = callee ? unwrap(callee) : undefined;
  return (
    c?.type === 'MemberExpression' &&
    // `items[filter]` calls whatever the variable names, not `filter`
    (c['computed'] === true
      ? staticString(child(c, 'property')!)
      : str(child(c, 'property') ?? c, 'name')) === 'filter' &&
    children(n, 'arguments').length > 0
  );
}

/**
 * The value is a yes or no, so asking whether it is truthy is the whole check:
 * `assert.ok(list.includes(x))`, `assert(result.success)`, `expect(a > b).toBeTruthy()`.
 * A variable counts when every value it holds is one. `depth` bounds the walk through variables.
 */
/** A constant, a new object or a collection: never the answer to a yes-or-no question. */
function isNeverYesOrNo(node: AstNode): boolean {
  let n = unwrap(node);
  while (n.type === 'AwaitExpression') n = unwrap(child(n, 'argument') ?? n);
  if (['Literal', 'ArrayExpression', 'ObjectExpression', 'NewExpression'].includes(n.type)) {
    return true;
  }
  if (n.type !== 'CallExpression') return false;
  const callee = child(n, 'callee');
  const c = callee ? unwrap(callee) : undefined;
  const prop = c?.type === 'MemberExpression' ? child(c, 'property') : c;
  return /^(filter|map|flatMap|slice|querySelectorAll)$/.test((prop && str(prop, 'name')) ?? '');
}

/** `page.locator('x').isVisible()`, with or without a `.catch`, not awaited: still a promise. */
function isPendingPredicate(node: AstNode): boolean {
  const n = unwrap(node);
  if (n.type !== 'CallExpression') return false;
  const callee = child(n, 'callee');
  const c = callee ? unwrap(callee) : undefined;
  if (c?.type !== 'MemberExpression') return false;
  const name = str(child(c, 'property') ?? c, 'name') ?? '';
  if (name === 'catch') return isPendingPredicate(child(c, 'object')!);
  return ASYNC_PREDICATE.test(name);
}

export function isBooleanValued(
  node: AstNode | undefined,
  valuesOf: Values = () => undefined,
  depth = 0,
  awaited = false,
): boolean {
  if (!node || depth > 3) return false;
  const n = unwrap(node);
  switch (n.type) {
    case 'BinaryExpression':
      return COMPARISONS.has(str(n, 'operator') ?? '');
    case 'UnaryExpression':
      return str(n, 'operator') === '!';
    case 'LogicalExpression': {
      const op = str(n, 'operator');
      const left = isBooleanValued(child(n, 'left'), valuesOf, depth);
      const right = isBooleanValued(child(n, 'right'), valuesOf, depth);
      if (op === '&&') return right;
      return op === '||' && left && right;
    }
    case 'CallExpression': {
      const callee = child(n, 'callee');
      const c = callee ? unwrap(callee) : undefined;
      if (!c) return false;
      const prop = c.type === 'MemberExpression' ? child(c, 'property') : c;
      const name = (prop && str(prop, 'name')) ?? '';
      // `await el.isVisible().catch(() => false)` is as much a yes or no as `el.isVisible()`. Not
      // awaited, it is the promise, which is truthy whatever the page holds.
      if (c.type === 'MemberExpression' && name === 'catch') {
        if (!awaited) return false;
        const handler = children(n, 'arguments')[0];
        const fn = handler ? unwrap(handler) : undefined;
        const body = fn?.type === 'ArrowFunctionExpression' ? child(fn, 'body') : undefined;
        return (
          body !== undefined &&
          boolLiteral(unwrap(body)) &&
          isBooleanValued(child(c, 'object'), valuesOf, depth, true)
        );
      }
      // an async predicate is a promise until it is awaited: `page.locator('x').isVisible()`
      // only as a method: a bare `isEnabled(config)` is the project's own function
      if (c.type === 'MemberExpression' && ASYNC_PREDICATE.test(name)) return awaited;
      return BOOLEAN_CALL.test(name);
    }
    case 'Identifier': {
      const name = str(n, 'name') ?? '';
      const values = valuesOf(name);
      if (values !== undefined) {
        if (values.length !== 1) return false;
        const { node: value, valuesOf: at } = values[0]!;
        if (isBooleanValued(value, at, depth + 1, awaited)) return true;
        // a constant or a collection is not a yes or no, whatever it is called: `const ok = true`,
        // `const rejected = items.filter(f)`
        if (isNeverYesOrNo(value)) return false;
        // a promise kept in a variable is truthy whatever it settles to, whatever it is called
        if (!awaited && isPendingPredicate(value)) return false;
      }
      // a value the walk cannot judge (a parameter, a `let`, a call): the name is the evidence
      return BOOLEAN_PROP.test(name);
    }
    case 'AwaitExpression':
      return isBooleanValued(child(n, 'argument'), valuesOf, depth, true);
    case 'MemberExpression': {
      if (n['computed'] === true) return false;
      const prop = child(n, 'property');
      // only an inline filter: a stored one can change after it is made
      if (prop && str(prop, 'name') === 'length') {
        const object = child(n, 'object');
        return object !== undefined && isFilterCall(object);
      }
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
 * truthiness check on a value that is already a yes or no, a falsiness check that is not an
 * absence check, a lookup kept in a variable, and a helper the rule cannot see into.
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
          if (SMOKE_TITLE.test(title) || GENERATED_TITLE.test(title) || isExistenceTitle(title)) {
            continue;
          }
          const library = test.testingLibrary === true;
          const assertions = test.assertions.map((a) => ({ ...a, library }));
          // One real check is enough: the existence checks are guards for it.
          const checksAValue = assertions.some(
            (a) =>
              a.strength > 1 ||
              a.custom ||
              (a.strength === 1 && isPresenceQuery(a.subject, a) && presenceChecks(a)) ||
              (TRUTHY.has(a.canonical) &&
                !a.negated &&
                isBooleanValued(a.subject, a.valuesOf, 0, a.resolves)) ||
              // `toBeFalsy` asks whether a value is missing, so only the negation is a truthiness check
              (a.canonical === 'toBeFalsy' && !a.negated) ||
              (a.canonical === 'toBeTruthy' && a.negated) ||
              isLookupResult(a),
          );
          if (checksAValue) continue;
          const weakAssertions = assertions.filter((a) => a.strength === 1);
          if (weakAssertions.length > 0 && weakAssertions.every(isLookupVariable)) continue;
          const weak = weakAssertions[0];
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
