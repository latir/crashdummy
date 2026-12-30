import { createHash } from 'node:crypto';
import { globToRegExp } from '../sources/testfiles.js';
import type { MatcherUse, TestCase, TestSummary } from '../types.js';
import {
  createLattice,
  type ArgKind,
  type Lattice,
  type MatcherOverrides,
  type MatcherRef,
  type Modifier as ResolveModifier,
} from '../rules/lattice.js';
import {
  child,
  children,
  isFunction,
  isNode,
  isTsValueWrapper,
  isTypeOnly,
  memberPath,
  sourceText,
  staticNumber,
  staticString,
  str,
  unwrap,
  type AstNode,
  type Visitor,
  type WalkContext,
} from '@crashdummy/shared';
import type { AssertionFact, ModuleMock, TestFacts, ValueOf } from './facts.js';

export type TestModifier = NonNullable<TestCase['modifier']>;

export interface SummaryOptions {
  /**
   * Extra function names that count as assertions, such as `expectValid` or `check*`. Matched
   * against the call's dotted path (`helpers.expectValid`); `*` is a wildcard.
   */
  assertFunctionNames?: readonly string[];
  /** User matcher overrides for the strength lattice. */
  matchers?: MatcherOverrides;
}

/** Bump when the summary shape or its derivation changes, so stale caches are ignored. */
export const SUMMARY_VERSION = 27;

export function hashText(text: string): string {
  return createHash('sha1').update(text).digest('hex').slice(0, 16);
}

/**
 * Maps a call path through the file's imports: `spec` from `import { test as spec }` becomes
 * `test`, and `vitest.test` from `import * as vitest` becomes `test`.
 */
type Norm = (path: string[] | undefined) => string[] | undefined;

// ---------------------------------------------------------------------------------------------
// Declarations: describe / it / test and their modifiers

interface Decl {
  kind: 'describe' | 'test';
  modifiers: TestModifier[];
  nameNode: AstNode;
  fn?: AstNode;
  /** `test('name', runCase)`: the body is a function defined elsewhere in the file. */
  fnRef?: AstNode;
  /**
   * Which parameter of the body is the test context (where `expect` can come from): the first for
   * `test(...)`, the second for `test.for(table)(...)`, none for `test.each(table)(...)`, whose
   * parameters are the table's data.
   */
  contextParam: number;
  timeout?: number;
}

const BASES: Record<string, { kind: 'describe' | 'test'; modifier?: TestModifier }> = {
  describe: { kind: 'describe' },
  suite: { kind: 'describe' },
  it: { kind: 'test' },
  test: { kind: 'test' },
  xdescribe: { kind: 'describe', modifier: 'skip' },
  fdescribe: { kind: 'describe', modifier: 'only' },
  xit: { kind: 'test', modifier: 'skip' },
  xtest: { kind: 'test', modifier: 'skip' },
  fit: { kind: 'test', modifier: 'only' },
};

const MODIFIER_WORDS: Record<string, TestModifier> = {
  skip: 'skip',
  only: 'only',
  todo: 'todo',
  fixme: 'fixme',
  fails: 'fails',
  failing: 'fails',
};

/** `.each` / `.for` (table) forms. `skipIf` and `runIf` are conditional, so they set no modifier. */
const TABLE_WORDS = new Set(['each', 'for']);
const CONDITIONAL_WORDS = new Set(['skipIf', 'runIf', 'todoIf']);
const KNOWN_FLAGS = new Set(['concurrent', 'sequential', 'serial', 'parallel', 'slow', 'shuffle']);

/** Find the dotted path of a declaration callee, looking through `.each(table)` and templates. */
function declPath(callee: AstNode, norm: Norm): string[] | undefined {
  const c = unwrap(callee);
  if (c.type === 'TaggedTemplateExpression') {
    const tag = child(c, 'tag');
    return tag ? declPath(tag, norm) : undefined;
  }
  if (c.type === 'CallExpression') {
    const inner = child(c, 'callee');
    const path = inner ? norm(memberPath(inner)) : undefined;
    const last = path?.[path.length - 1];
    if (path && last !== undefined && (TABLE_WORDS.has(last) || CONDITIONAL_WORDS.has(last))) {
      return path;
    }
    return undefined;
  }
  return norm(memberPath(c));
}

/**
 * `params` are the parameters of the function the call is written in, when that function only runs
 * where it is called. `function wrapper(name, fn) { test(name, fn) }` declares a test whose title
 * and body come from each call of `wrapper`.
 */
function parseDecl(call: AstNode, norm: Norm, params?: readonly string[]): Decl | undefined {
  const callee = child(call, 'callee');
  if (!callee) return undefined;
  const path = declPath(callee, norm);
  if (!path) return undefined;

  const base = BASES[path[0] ?? ''];
  if (!base) return undefined;
  let kind = base.kind;
  const modifiers: TestModifier[] = base.modifier ? [base.modifier] : [];
  let segments = path.slice(1);

  // Playwright: test.describe, test.describe.skip, ...
  if (path[0] === 'test' && segments[0] === 'describe') {
    kind = 'describe';
    segments = segments.slice(1);
  }
  for (const word of segments) {
    const mod = MODIFIER_WORDS[word];
    if (mod) modifiers.push(mod);
    else if (!TABLE_WORDS.has(word) && !CONDITIONAL_WORDS.has(word) && !KNOWN_FLAGS.has(word)) {
      return undefined; // for example test.step, test.use, test.beforeEach
    }
  }

  const args = children(call, 'arguments');
  const nameNode = args[0];
  if (!nameNode || isFunction(unwrap(nameNode))) return undefined;
  const fn = args.map(unwrap).find(isFunction);
  // A titled test can name its body: test('adds', addsCase). Needs a string title, so that
  // test.skip(isMobile, 'reason') inside a body is not mistaken for a declaration.
  const isParam = (n: AstNode): boolean =>
    params !== undefined && n.type === 'Identifier' && params.includes(str(n, 'name') ?? '');
  const titleIsParam = isParam(unwrap(nameNode));
  const fnRef =
    !fn && (staticString(nameNode) !== undefined || titleIsParam)
      ? args
          .slice(1)
          .map(unwrap)
          .find((a) => a.type === 'Identifier' && (!titleIsParam || isParam(a)))
      : undefined;
  const isTodo = modifiers.includes('todo');
  // `test.skip(condition, 'reason')` inside a body is not a declaration: it needs a body.
  if (!fn && !fnRef && !isTodo) return undefined;

  const table = segments.find((w) => TABLE_WORDS.has(w));
  const decl: Decl = {
    kind,
    modifiers,
    nameNode,
    contextParam: table === 'for' ? 1 : table ? -1 : 0,
    ...(fn ? { fn } : {}),
    ...(fnRef ? { fnRef } : {}),
  };
  for (const arg of args.slice(1)) {
    const u = unwrap(arg);
    if (u === fn || u === fnRef) continue;
    const n = staticNumber(u);
    if (n !== undefined) decl.timeout = n;
    else if (u.type === 'ObjectExpression') applyOptions(u, decl);
  }
  return decl;
}

/** `{ timeout, skip, only, todo }` option objects (Vitest, Playwright, node:test). */
function applyOptions(obj: AstNode, decl: Decl): void {
  for (const prop of children(obj, 'properties')) {
    if (prop.type !== 'Property') continue;
    const keyNode = child(prop, 'key');
    const value = child(prop, 'value');
    if (!keyNode || !value) continue;
    const key = str(keyNode, 'name') ?? staticString(keyNode);
    if (key === 'timeout') {
      const n = staticNumber(value);
      if (n !== undefined) decl.timeout = n;
      continue;
    }
    const mod = key === undefined ? undefined : MODIFIER_WORDS[key];
    if (!mod) continue;
    const v = unwrap(value);
    const off = v.type === 'Literal' && (v.value === false || v.value === null);
    if (!off) decl.modifiers.push(mod);
  }
}

function pickModifier(mods: readonly TestModifier[]): TestModifier | undefined {
  for (const m of ['skip', 'only', 'todo', 'fixme', 'fails'] as const) {
    if (mods.includes(m)) return m;
  }
  return undefined;
}

// ---------------------------------------------------------------------------------------------
// Assertions: expect chains, node:assert, custom helpers

const CHAIN_MODS = new Set(['not', 'resolves', 'rejects']);
/** `expectTypeOf(fn).returns`, `.parameters`, `.items`: pick a part of the type to check. */
const TYPE_SELECTORS = new Set([
  'returns',
  'parameters',
  'constructorParameters',
  'instance',
  'items',
  'guards',
  'asserts',
  'branded',
  'thisParameter',
]);
/** `expectTypeOf(fn).parameter(0)`: the same, taking an argument. */
const TYPE_SELECTOR_CALLS = new Set(['parameter']);
/**
 * Chai's language chains and flags: `expect(x).to.be.equal(1)`, `.to.not.have.been.called`. They
 * read as English and change nothing, except `deep`, which compares by value, and `not`.
 */
const CHAI_WORDS = new Set([
  'to',
  'be',
  'been',
  'is',
  'that',
  'which',
  'and',
  'has',
  'have',
  'with',
  'at',
  'of',
  'same',
  'but',
  'does',
  'still',
  'also',
  'deep',
  'nested',
  'own',
  'ordered',
  'any',
  'all',
  'itself',
]);
/**
 * Chai call matchers after which the chain asserts on something else: in
 * `expect(o).to.have.property('count').that.equals(2)`, `equals` checks `o.count`.
 */
const CHAI_SUBJECT_CHANGERS = new Set([
  'property',
  'ownProperty',
  'nestedProperty',
  'ownPropertyDescriptor',
]);

/**
 * Chai assertions that are a property, not a call: `expect(x).to.be.true`,
 * `expect(spy).to.have.been.calledOnce` (sinon-chai), `await expect(p).to.be.rejected`
 * (chai-as-promised), `.to.be.reverted` (hardhat).
 */
export const CHAI_PROPERTY_ASSERTIONS = new Set([
  'true',
  'false',
  'null',
  'undefined',
  'NaN',
  'exist',
  'empty',
  'ok',
  'finite',
  'extensible',
  'sealed',
  'frozen',
  'arguments',
  'called',
  'calledOnce',
  'calledTwice',
  'calledThrice',
  'notCalled',
  'calledWithNew',
  'rejected',
  'fulfilled',
  'reverted',
]);
/**
 * Chai's call matchers. Without chai's words or chai's own `expect`, only these names mark an
 * assertion as chai's, so Jest's aliases (`lastCalledWith`) and custom matchers keep their names.
 */
const CHAI_MATCHERS = new Set([
  'equal',
  'equals',
  'eq',
  'eql',
  'eqls',
  'include',
  'includes',
  'contain',
  'contains',
  'lengthOf',
  'length',
  'match',
  'matches',
  'string',
  'property',
  'ownProperty',
  'haveOwnProperty',
  'ownPropertyDescriptor',
  'keys',
  'key',
  'instanceOf',
  'instanceof',
  'a',
  'an',
  'above',
  'gt',
  'greaterThan',
  'least',
  'gte',
  'greaterThanOrEqual',
  'below',
  'lt',
  'lessThan',
  'most',
  'lte',
  'lessThanOrEqual',
  'within',
  'closeTo',
  'approximately',
  'throw',
  'throws',
  'Throw',
  'satisfy',
  'satisfies',
  'members',
  'oneOf',
  'respondTo',
  'respondsTo',
  'change',
  'changes',
  'increase',
  'increases',
  'decrease',
  'decreases',
  'by',
  'rejectedWith',
  'revertedWith',
  'revertedWithCustomError',
  'revertedWithPanic',
  'emit',
  'calledWith',
  'calledWithExactly',
  'calledWithMatch',
  'calledOnceWith',
  'calledOnceWithExactly',
  'neverCalledWith',
  'callCount',
  'returned',
  'thrown',
  'calledOn',
  'calledBefore',
  'calledAfter',
  'changeTokenBalance',
  'changeTokenBalances',
  'changeEtherBalance',
  'changeEtherBalances',
]);
/** Chai assertions that settle later and must be awaited or returned for a failure to count. */
export const ASYNC_ASSERTIONS = new Set([
  'chai.rejected',
  'chai.fulfilled',
  'chai.rejectedWith',
  'chai.reverted',
  'chai.revertedWith',
  'chai.revertedWithCustomError',
  'chai.revertedWithPanic',
  'chai.emit',
  'chai.changeTokenBalance',
  'chai.changeTokenBalances',
  'chai.changeEtherBalance',
  'chai.changeEtherBalances',
]);
/** Chai names a matcher `chai.<name>` (`chai.deep.equal` under `deep`); the lattice places them. */
const isJestStyle = (name: string): boolean => /^to[A-Z]/.test(name);
const EXPECT_ROOTS = new Set([
  'expect',
  'expect.soft',
  'expect.poll',
  'expect.element',
  'expectTypeOf',
]);

interface Assertion {
  ref: MatcherRef;
  /** Matched by `assertFunctionNames`: an opaque helper, not a framework assertion. */
  custom?: true;
  /** A name trusted for now but declared further down the file; see `Entry`. */
  pendingCall?: { name: string; method?: string };
  /** `expectTypeOf(...)`: checks a type, so runtime rules (literals, promises) do not apply. */
  typeLevel?: true;
  /** The value being checked, for mock detection. */
  subject: AstNode | undefined;
  /** The two values an equality compares, when the call packs them into one argument. */
  operands?: readonly AstNode[];
}

function argKind(arg: AstNode | undefined, norm: Norm): ArgKind {
  if (!arg) return 'none';
  const a = unwrap(arg);
  if (a.type === 'CallExpression') {
    const callee = child(a, 'callee');
    const path = callee ? norm(memberPath(callee)) : undefined;
    if (path?.join('.') === 'expect.anything') return 'anything';
    return 'other';
  }
  if (a.type === 'Literal') return 'regex' in a ? 'other' : 'literal';
  if (a.type === 'TemplateLiteral') {
    return children(a, 'expressions').length === 0 ? 'literal' : 'other';
  }
  if (a.type === 'UnaryExpression') {
    const inner = child(a, 'argument');
    return inner && unwrap(inner).type === 'Literal' ? 'literal' : 'other';
  }
  if (a.type === 'Identifier') {
    const name = str(a, 'name');
    return name === 'undefined' || name === 'NaN' || name === 'Infinity' ? 'literal' : 'other';
  }
  return 'other';
}

const ASSERT_CALLEE_ARG: Record<string, number> = {
  'assert.throws': 1,
  'assert.rejects': 1,
  'assert.doesNotThrow': 1,
  'assert.doesNotReject': 1,
};

/** In strict mode (`node:assert/strict`, `assert.strict`) the loose methods are the strict ones. */
const STRICT_METHODS: Record<string, string> = {
  equal: 'strictEqual',
  notEqual: 'notStrictEqual',
  deepEqual: 'deepStrictEqual',
  notDeepEqual: 'notDeepStrictEqual',
};

/** A function named like a check: `expectNoViolations`, `assertValid`. Not `expected` or `assertion`. */
const HELPER_NAME = /^(expect|assert)[A-Z_]/;
const SKIP_CALLS = new Set([
  'expect',
  'assert',
  'describe',
  'it',
  'test',
  'beforeEach',
  'afterEach',
]);

/** The names a body calls, sorted and without the framework's own, for telling tests apart. */
function calledNames(body: AstNode): string[] {
  const names = new Set<string>();
  const visit = (node: AstNode): void => {
    if (node.type === 'CallExpression') {
      const callee = child(node, 'callee');
      const c = callee ? unwrap(callee) : undefined;
      const name =
        c?.type === 'Identifier'
          ? str(c, 'name')
          : c?.type === 'MemberExpression' && c['computed'] !== true
            ? str(child(c, 'property') ?? c, 'name')
            : undefined;
      if (name && !SKIP_CALLS.has(name) && !/^(to[A-Z]|not$|resolves$|rejects$)/.test(name)) {
        names.add(name);
      }
    }
    for (const value of Object.values(node)) {
      const kids = Array.isArray(value) ? value : [value];
      for (const k of kids) if (isNode(k)) visit(k);
    }
  };
  visit(body);
  return [...names].sort().slice(0, 60);
}

/**
 * The names and literal values a body is written with, each once, as short fingerprints. A test
 * that was renamed and extended still has nearly all of them.
 */
function bodyWords(body: AstNode): string[] {
  const words = new Set<string>();
  const visit = (node: AstNode): void => {
    if (node.type === 'Identifier' || node.type === 'JSXIdentifier') {
      const name = str(node, 'name');
      if (name && name.length > 2) words.add(name);
    } else if (node.type === 'Literal') {
      const value = node['value'];
      if (typeof value === 'string' || typeof value === 'number') words.add(JSON.stringify(value));
    } else if (node.type === 'TemplateElement') {
      const value = node['value'] as { raw?: unknown } | undefined;
      if (typeof value?.raw === 'string' && value.raw !== '') words.add(JSON.stringify(value.raw));
    }
    for (const value of Object.values(node)) {
      const kids = Array.isArray(value) ? value : [value];
      for (const k of kids) if (isNode(k)) visit(k);
    }
  };
  visit(body);
  return [...words].map((w) => hashText(w).slice(0, 8));
}

/**
 * A fingerprint of each statement of a body, with the arguments of its matcher calls left out. Two
 * tests share a statement's fingerprint when only the values they expect differ, so a changed input
 * is told apart from a changed expectation.
 */
function bodySteps(body: AstNode, matcherCalls: ReadonlySet<AstNode>): string[] {
  const blank = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(blank);
    if (typeof v !== 'object' || v === null) return v;
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(v)) {
      out[key] =
        key === 'arguments' && matcherCalls.has(v as AstNode) ? [] : blank(value as unknown);
    }
    return out;
  };
  const statements = body.type === 'BlockStatement' ? children(body, 'body') : [body];
  return statements.map((s) => hashNode(blank(s) as AstNode).slice(0, 16));
}

const CALL_WITH = /^(toHaveBeen(Nth|Last)?CalledWith|toBeCalledWith|lastCalledWith|nthCalledWith)$/;

/** Assertions a test runner puts on the test's own argument (ava, tap): `t.is`, `t.true`, ... */
/**
 * Browser waits that name what they wait for and fail the test when it never comes:
 * `page.waitForURL('**\/list')`, `page.waitForSelector('.row')`, `locator.waitFor()`. A fixed
 * sleep (`waitForTimeout`) or a wait for any page to load (`waitForLoadState`) checks nothing.
 */
const TARGETED_WAITS = new Set([
  'waitForURL',
  'waitForSelector',
  'waitForResponse',
  'waitForRequest',
  'waitForEvent',
  'waitForFunction',
]);
/** Methods of the AWS CDK's `Template` that fail the test when the template does not match. */
const CDK_TEMPLATE_ASSERTIONS = new Set([
  'hasResource',
  'hasResourceProperties',
  'resourceCountIs',
  'resourcePropertiesCountIs',
  'hasOutput',
  'hasParameter',
  'hasMapping',
  'hasCondition',
  'templateMatches',
  'hasError',
  'hasWarning',
  'hasInfo',
  'hasNoError',
  'hasNoWarning',
  'hasNoInfo',
]);
const CDK_ASSERTION_MODULES = ['aws-cdk-lib/assertions', '@aws-cdk/assertions'];
const CONTEXT_ASSERTIONS = new Set([
  'is',
  'not',
  'true',
  'false',
  'truthy',
  'falsy',
  'deepEqual',
  'notDeepEqual',
  'like',
  'throws',
  'throwsAsync',
  'notThrows',
  'notThrowsAsync',
  'regex',
  'notRegex',
  'snapshot',
  'assert',
  'pass',
  'fail',
  'equal',
  'notEqual',
  'same',
  'ok',
  'notOk',
  'match',
  'rejects',
  'resolves',
]);

const HTTP_STEPS = new Set([
  'get',
  'post',
  'put',
  'patch',
  'delete',
  'del',
  'head',
  'options',
  'send',
  'set',
  'query',
  'field',
  'attach',
  'auth',
  'type',
  'accept',
]);

/**
 * `.expect(status)` on a request chain (supertest): the call that checks the response. A chain
 * that starts from `expect(...)` is not one, and a bare `.expect(...)` needs an HTTP step before it.
 */
function isSupertestExpect(member: AstNode, args: AstNode[]): boolean {
  if (member['computed'] === true || args.length === 0) return false;
  const prop = child(member, 'property');
  if (!prop || str(prop, 'name') !== 'expect') return false;
  let n: AstNode | undefined = child(member, 'object');
  let step = false;
  for (let guard = 0; n && guard < 30; guard++) {
    n = unwrap(n);
    if (n.type === 'CallExpression') {
      const callee = child(n, 'callee');
      const inner = callee ? unwrap(callee) : undefined;
      if (inner?.type === 'MemberExpression') {
        const p = child(inner, 'property');
        if (p && HTTP_STEPS.has(str(p, 'name') ?? '')) step = true;
        n = child(inner, 'object');
      } else {
        n = inner;
      }
    } else if (n.type === 'MemberExpression') {
      n = child(n, 'object');
    } else if (n.type === 'AwaitExpression') {
      n = child(n, 'argument');
    } else {
      return step && n.type === 'Identifier' && str(n, 'name') !== 'expect';
    }
  }
  return false;
}

const ASSERT_MODULES = new Set(['assert', 'node:assert']);
const ASSERT_STRICT_MODULES = new Set(['assert/strict', 'node:assert/strict']);

/** What a local name stands for when it comes from `node:assert`, by import or by `require`. */
type AssertBinding =
  { kind: 'namespace'; strict: boolean } | { kind: 'named'; imported: string; strict: boolean };

/** The part of a scope binding that the assertion finder needs. */
interface BindingInfo {
  assert?: AssertBinding;
  /** A function parameter. In a `node:test` file one of them is the context: `ctx.assert.equal(...)`. */
  param?: boolean;
  /** A parameter of the function a test runs: where vitest's `({ expect }) => ...` comes from. */
  testContext?: boolean;
  /** For a destructured context parameter: the property it came from (`{ expect: localExpect }`). */
  contextProp?: string;
  /** The whole context object (`(ctx) => ctx.expect(...)`), not a property of it. */
  contextObject?: boolean;
  importFrom?: string;
}

class AssertionFinder {
  constructor(
    private readonly custom: readonly RegExp[],
    private readonly norm: Norm,
    /** Resolves a name in the scope where it is used. */
    private readonly lookup: (name: string) => BindingInfo | undefined,
    /** Whether the file is a `node:test` file. */
    private readonly isNodeTest: () => boolean,
    /** Whether a call path names a function or method written in this file, which is followed. */
    private readonly localState: (path: string[]) => 'none' | 'local' | 'pending',
    /** Whether the file imports a module (imports come first, so they are known by now). */
    private readonly imports: (spec: string) => boolean = () => false,
  ) {}

  find(call: AstNode): Assertion | undefined {
    const callee = child(call, 'callee');
    if (!callee) return undefined;
    const c = unwrap(callee);
    const args = children(call, 'arguments');

    if (c.type === 'MemberExpression') {
      const chain = this.expectChain(c, args);
      if (chain) return chain;
      // a method written in this file is followed instead, whatever it is called
      const written = memberPath(c);
      const wait =
        written && this.localState(written) !== 'none' ? undefined : this.targetedWait(c, args);
      if (wait) return wait;
      // the CDK's template assertions, on any receiver: `Template.fromStack(stack).hasResource(...)`,
      // `this.template.resourceCountIs(...)`
      const method = c['computed'] === true ? undefined : str(child(c, 'property') ?? c, 'name');
      if (
        method &&
        !(written && this.localState(written) !== 'none') &&
        CDK_TEMPLATE_ASSERTIONS.has(method) &&
        CDK_ASSERTION_MODULES.some((m) => this.imports(m))
      ) {
        return { ref: { name: `cdk.${method}` }, subject: undefined, custom: true };
      }
      // supertest: `request(app).post('/x').send(body).expect(400)`
      if (isSupertestExpect(c, args)) {
        return { ref: { name: 'supertest.expect' }, subject: undefined, custom: true };
      }
    }

    // The path as written: `helpers.expectOk(...)` is a local name, so it must not go through
    // the framework-name normalizer.
    const path = memberPath(c);
    if (!path) return undefined;
    const asserted = this.assertCall(path, args);
    if (asserted) return asserted;

    // ava and tap hand each test its assertions: `t.is(a, b)`, `t.deepEqual(a, b)`
    if (
      path.length === 2 &&
      CONTEXT_ASSERTIONS.has(path[1] ?? '') &&
      this.isContextObject(path[0] ?? '')
    ) {
      return { ref: { name: path.join('.') }, subject: args[0], custom: true };
    }
    // sinon's own assertions: `sinon.assert.calledOnce(stub)`
    if (path.length === 3 && path[0] === 'sinon' && path[1] === 'assert') {
      return { ref: { name: path.join('.') }, subject: args[0], custom: true };
    }

    if (path[0] !== 'expect' && this.custom.some((re) => re.test(path.join('.')))) {
      return { ref: { name: path.join('.') }, subject: args[0], custom: true };
    }
    // `expectValid(x)`, `assertNoViolations(x)`: by convention a function named like this checks
    // something. One imported from another file cannot be followed, so the name has to do. One
    // written in this file is followed instead, so a local `expectOk` that checks nothing still
    // counts as nothing.
    // The written path is what the name rule reads, but a framework entry point under another
    // name (`expect as expectCheck`, `v.expectTypeOf`) is still the framework, not a helper.
    const last = path[path.length - 1] ?? '';
    const entry = this.norm(path)?.[0];
    if (
      path[0] !== 'expect' &&
      path[0] !== 'assert' &&
      path[0] !== 'expectTypeOf' &&
      entry !== 'expect' &&
      entry !== 'assert' &&
      entry !== 'expectTypeOf' &&
      HELPER_NAME.test(last)
    ) {
      const state = this.localState(path);
      if (state === 'local') return undefined; // followed instead
      return {
        ref: { name: path.join('.') },
        subject: args[0],
        custom: true,
        // declared further down: what it is, a readable helper or not, is known when finished
        ...(state === 'pending'
          ? {
              pendingCall: { name: path[0] ?? '', ...(path.length > 1 ? { method: path[1] } : {}) },
            }
          : {}),
      };
    }
    return undefined;
  }

  /**
   * `page.waitForURL(pattern)`, `page.locator('.row').waitFor()`: a wait for something named,
   * which fails the test when it never comes. Counted without a strength, like `sinon.assert`.
   */
  private targetedWait(member: AstNode, args: AstNode[]): Assertion | undefined {
    if (member['computed'] === true) return undefined;
    const name = str(child(member, 'property') ?? member, 'name') ?? '';
    // the target is the first argument: a wait for nothing in particular checks nothing
    if (TARGETED_WAITS.has(name) && args.length > 0) {
      return { ref: { name: `wait.${name}` }, subject: undefined, custom: true };
    }
    // `locator.waitFor()` or `locator.waitFor({ state: 'visible' })`: the locator is the target.
    // Anything else named `waitFor` with other arguments is somebody's own method.
    if (name === 'waitFor') {
      const first = args[0] ? unwrap(args[0]) : undefined;
      const options =
        args.length === 0 ||
        (args.length === 1 &&
          first?.type === 'ObjectExpression' &&
          children(first, 'properties').every((p) =>
            ['state', 'timeout'].includes(str(child(p, 'key') ?? p, 'name') ?? ''),
          ));
      if (options) return { ref: { name: 'wait.waitFor' }, subject: undefined, custom: true };
    }
    return undefined;
  }

  /** A chai assertion that is a property: `expect(x).to.be.true`. */
  findProperty(member: AstNode): Assertion | undefined {
    const prop = child(member, 'property');
    if (
      member['computed'] === true ||
      !CHAI_PROPERTY_ASSERTIONS.has(str(prop ?? member, 'name') ?? '')
    )
      return undefined;
    const found = this.expectChain(member, []);
    return found?.ref.name.startsWith('chai.') ? found : undefined;
  }

  private expectChain(member: AstNode, args: AstNode[]): Assertion | undefined {
    if (member['computed'] === true) return undefined;
    const prop = child(member, 'property');
    const matcher = prop ? str(prop, 'name') : undefined;
    const object = child(member, 'object');
    if (!matcher || !object) return undefined;

    let obj = unwrap(object);
    let negated = false;
    const modifiers: ResolveModifier[] = [];
    let selectors = false;
    let deep = false;
    let chai = false;
    /** `value.should.equal(1)`: chai's `should` style, where the value is the object of `should`. */
    let should: AstNode | undefined;
    /** The nearest earlier chai call that moved what the chain checks (`.property('count')`). */
    let moved: AstNode | undefined;
    for (;;) {
      if (obj.type === 'MemberExpression' && obj['computed'] !== true) {
        const p = child(obj, 'property');
        const name = p ? str(p, 'name') : undefined;
        const inner = child(obj, 'object');
        if (!name || !inner) break;
        if (name === 'should' && !isJestStyle(matcher)) {
          should = inner;
          break;
        }
        if (CHAIN_MODS.has(name)) {
          if (name === 'not') negated = !negated;
          else modifiers.push(name as ResolveModifier);
        } else if (CHAI_WORDS.has(name) && !isJestStyle(matcher)) {
          chai = true;
          if (name === 'deep') deep = true;
        } else if (CHAI_PROPERTY_ASSERTIONS.has(name) && !isJestStyle(matcher)) {
          // `expect(x).to.be.true.and.not.false`: an assertion earlier in the chain, recorded on
          // its own, that the chain goes on past
          chai = true;
        } else if (name === 'eventually' && !isJestStyle(matcher)) {
          // chai-as-promised: the assertion is on what the promise resolves to
          chai = true;
          modifiers.push('resolves');
        } else if (TYPE_SELECTORS.has(name)) {
          selectors = true;
        } else break;
        obj = unwrap(inner);
      } else if (obj.type === 'CallExpression') {
        // `expectTypeOf(f).parameter(0).toBeNumber()`: a call that picks a part of the type
        const callee = child(obj, 'callee');
        const c = callee ? unwrap(callee) : undefined;
        const p = c?.type === 'MemberExpression' ? child(c, 'property') : undefined;
        const name = p ? str(p, 'name') : undefined;
        const inner = c ? child(c, 'object') : undefined;
        if (!name || !inner) break;
        if (TYPE_SELECTOR_CALLS.has(name)) selectors = true;
        else if (CHAI_MATCHERS.has(name) && !isJestStyle(matcher)) {
          // `expect(o).to.have.property('count').that.equals(2)`: an assertion earlier in the
          // chain, recorded on its own, that the chain goes on past
          chai = true;
          if (CHAI_SUBJECT_CHANGERS.has(name)) moved ??= obj;
        } else break;
        obj = unwrap(inner);
      } else break;
    }
    if (should) {
      return {
        ref: {
          name: `chai.${deep ? 'deep.' : ''}${matcher}`,
          negated,
          arg: this.matcherArg(matcher, args),
          modifiers,
        },
        subject: should,
      };
    }
    if (obj.type !== 'CallExpression') return undefined;
    const expectCallee = child(obj, 'callee');
    const root = expectCallee ? this.norm(memberPath(expectCallee))?.join('.') : undefined;
    if (!root || !EXPECT_ROOTS.has(root)) return undefined;
    const typeLevel = root === 'expectTypeOf';
    // `.parameter(0)` picks a part of the type: it is followed to the final matcher but is never
    // an assertion itself, or a projection that checks nothing would count as one
    if (typeLevel && (TYPE_SELECTOR_CALLS.has(matcher) || TYPE_SELECTORS.has(matcher))) {
      return undefined;
    }
    // selectors only mean something on `expectTypeOf`: `expect(x).returns.toBe(1)` is not one
    if (selectors && !typeLevel) return undefined;

    if (chai && typeLevel) return undefined;
    // chai's when its words led here, its `expect` was imported, or the matcher is one of its
    // own; anything else (Jest's `lastCalledWith`, a custom matcher) keeps its name
    const head = expectCallee ? memberPath(expectCallee)?.[0] : undefined;
    const chaiExpect = head !== undefined && this.lookup(head)?.importFrom === 'chai';
    const isChai =
      !typeLevel &&
      !isJestStyle(matcher) &&
      (chai || chaiExpect || CHAI_MATCHERS.has(matcher) || CHAI_PROPERTY_ASSERTIONS.has(matcher));
    const name = isChai ? `chai.${deep ? 'deep.' : ''}${matcher}` : matcher;
    const subject = moved ?? children(obj, 'arguments')[0];
    return {
      ref: {
        name,
        negated,
        arg: this.matcherArg(matcher, args),
        // `resolves` on a type is part of the type, not an await the test must make
        modifiers: typeLevel ? [] : modifiers,
      },
      subject: root === 'expect.poll' ? undefined : subject,
      ...(typeLevel ? { typeLevel: true as const } : {}),
    };
  }

  /** Whether a name is the whole test context: `t` in `test('x', (t) => ...)`. */
  private isContextObject(name: string): boolean {
    const b = this.lookup(name);
    return b?.testContext === true && b.contextObject === true;
  }

  /**
   * What the matcher is given. `toHaveBeenCalledWith(expect.anything(), 'ws_1')` pins its other
   * arguments, so one `expect.anything()` among them does not make the check an existence one.
   */
  private matcherArg(matcher: string, args: AstNode[]): ArgKind {
    const first = argKind(args[0], this.norm);
    if (!CALL_WITH.test(matcher) || args.length < 2) return first;
    const kinds = args.map((a) => argKind(a, this.norm));
    return kinds.find((k) => k !== 'anything') ?? 'anything';
  }

  /**
   * `assert.equal(...)`, `strictEqual(...)`, `ctx.assert.equal(...)`. What the first name stands
   * for comes from its binding in the scope of the call, so a local `assert` or `check` that
   * happens to share a name with an import is not node:assert.
   */
  private assertCall(path: string[], args: AstNode[]): Assertion | undefined {
    const head = path[0] ?? '';
    const binding = this.lookup(head);
    let rest: string[];
    let strict: boolean;
    let method: string | undefined;

    const viaContext = path[1] === 'assert' && binding?.param === true && this.isNodeTest();
    if (viaContext) {
      // the callback parameter of a node:test test; its assert object is the loose one
      rest = path.slice(2);
      strict = rest.includes('strict');
    } else if (path.length === 1 && binding?.assert?.kind === 'named') {
      method = binding.assert.imported;
      strict = binding.assert.strict;
      rest = [];
    } else {
      const ns: AssertBinding | undefined =
        binding?.assert?.kind === 'namespace'
          ? binding.assert
          : // `assert` from another library, or an unresolved global, behaves like the loose one
            head === 'assert' && (binding === undefined || binding.importFrom !== undefined)
            ? { kind: 'namespace', strict: false }
            : undefined;
      if (!ns) return undefined;
      rest = path.slice(1);
      strict = ns.strict || rest.includes('strict');
    }

    if (method === undefined) {
      const names = rest.filter((s) => s !== 'strict');
      if (names.length === 0 && !viaContext) method = 'ok';
      else if (names.length === 1) method = names[0];
    }
    if (!method) return undefined;
    // riteway's `assert({ given, should, actual, expected })` is a deep equality check. Only when
    // the name comes from riteway: node's `assert({ actual, expected })` just checks truthiness.
    const fromRiteway =
      binding?.importFrom === 'riteway' || (binding?.importFrom?.startsWith('riteway/') ?? false);
    if (fromRiteway && method === 'ok' && rest.length === 0 && args.length === 1) {
      const object = unwrap(args[0]!);
      const actual = objectProperty(object, 'actual');
      const expected = objectProperty(object, 'expected');
      const actualValue = actual ? child(actual, 'value') : undefined;
      const expectedValue = expected ? child(expected, 'value') : undefined;
      if (actualValue && expectedValue) {
        return {
          ref: { name: 'assert.deepEqual', arg: argKind(expectedValue, this.norm) },
          subject: actualValue,
          operands: [actualValue, expectedValue],
        };
      }
    }
    if (strict) method = STRICT_METHODS[method] ?? method;
    const name = `assert.${method}`;
    const argIndex = ASSERT_CALLEE_ARG[name] ?? 0;
    return { ref: { name, arg: argKind(args[argIndex], this.norm) }, subject: args[0] };
  }
}

// ---------------------------------------------------------------------------------------------
// Mock detection

const MOCK_FACTORIES = new Set([
  'vi.fn',
  'vi.spyOn',
  'vi.mocked',
  'jest.fn',
  'jest.spyOn',
  'jest.mocked',
]);
const MODULE_MOCKS = new Set(['vi.mock', 'vi.doMock', 'jest.mock', 'jest.doMock']);

interface SubjectSignals {
  root?: string;
  /** The subject goes through `.mock` or `vi.mocked(...)`. */
  viaMock: boolean;
}

function subjectSignals(subject: AstNode | undefined, norm: Norm): SubjectSignals {
  let n = subject ? unwrap(subject) : undefined;
  let viaMock = false;
  for (let guard = 0; n && guard < 50; guard++) {
    if (n.type === 'Identifier') return { root: str(n, 'name') ?? '', viaMock };
    if (n.type === 'AwaitExpression') {
      const arg = child(n, 'argument');
      n = arg ? unwrap(arg) : undefined;
    } else if (n.type === 'MemberExpression') {
      const p = child(n, 'property');
      if (n['computed'] !== true && p && str(p, 'name') === 'mock') viaMock = true;
      const o = child(n, 'object');
      n = o ? unwrap(o) : undefined;
    } else if (n.type === 'CallExpression') {
      const callee = child(n, 'callee');
      const path = callee ? norm(memberPath(callee)) : undefined;
      if (path && MOCK_FACTORIES.has(path.join('.'))) viaMock = true;
      n = callee ? unwrap(callee) : undefined;
    } else {
      break;
    }
  }
  return { viaMock };
}

// ---------------------------------------------------------------------------------------------
// Body hash

const HASH_SKIP = new Set([
  'start',
  'end',
  'raw',
  'loc',
  'range',
  'typeAnnotation',
  'typeParameters',
  'typeArguments',
  'returnType',
  'decorators',
]);

/**
 * Hash of an AST subtree that ignores positions, comments, formatting and type annotations.
 * Primitive values keep their type, so `1` and `'1'` differ. Runtime TypeScript (namespaces,
 * enums) is hashed; type-only nodes are not.
 */
export function hashNode(node: AstNode | undefined): string {
  const h = createHash('sha1');
  const feed = (v: unknown): void => {
    if (Array.isArray(v)) {
      h.update('[');
      for (const x of v) feed(x);
      h.update(']');
    } else if (typeof v === 'object' && v !== null) {
      const obj = v as Record<string, unknown>;
      if (typeof obj['type'] === 'string') {
        const n = obj as AstNode;
        if (isTypeOnly(n)) return;
        if (isTsValueWrapper(n)) {
          feed(obj['expression']); // `x as T` hashes like `x`
          return;
        }
      }
      h.update('{');
      for (const key of Object.keys(obj)) {
        if (HASH_SKIP.has(key)) continue;
        // `optional` is a type-level marker on identifiers and parameters, but it changes what
        // `a?.b()` and `a.b?.()` do at runtime.
        if (
          key === 'optional' &&
          obj['type'] !== 'MemberExpression' &&
          obj['type'] !== 'CallExpression'
        ) {
          continue;
        }
        h.update(key);
        h.update(':');
        feed(obj[key]);
      }
      h.update('}');
    } else {
      // type-tagged and JSON-escaped, so 1, '1', true and 'true' are all different
      h.update(`${typeof v}:${typeof v === 'bigint' ? `${v}n` : JSON.stringify(v)},`);
    }
  };
  feed(node ?? null);
  return h.digest('hex').slice(0, 12);
}

// ---------------------------------------------------------------------------------------------
// Imports

const FRAMEWORK_MODULES: Record<string, TestSummary['framework']> = {
  vitest: 'vitest',
  '@jest/globals': 'jest',
  '@playwright/test': 'playwright',
  'node:test': 'node-test',
  test: 'node-test',
};

// ---------------------------------------------------------------------------------------------
// Lexical scopes
//
// Names are resolved through real scopes, not by spelling, so a mock or helper called `result` or
// `check` in one test never leaks into another, and a local `expect` is not the framework's.
// Helpers are resolved when the walk is finished, so one declared after the test that uses it is
// still found. Mock state is the opposite: it is read at the moment of each use, because a later
// `fn = realFn` must not change what an earlier `expect(fn)` was about.

/** Whether a value is a mock, as of one moment. Module mocks are checked once the walk is done. */
interface MockState {
  mock: boolean;
  /** Modules this value was imported from along the way; mocked if `vi.mock` names one of them. */
  imports: string[];
}

const NOT_MOCK: MockState = { mock: false, imports: [] };

/** Code that runs only when called: a named function, or a method of a local object. */
interface HelperDef {
  node: AstNode;
  entries: Entry[];
  /** Tests declared inside it, relative to it. They exist only where it is called. */
  templates: RawTest[];
  /** How many describe frames were open where it was defined. */
  frameBase: number;
  /** A test body handed to a wrapper that calls `test.skip()` or `test.fixme()` unconditionally. */
  modifier?: TestModifier;
  /** The scope it was defined in. */
  outer: Scope;
  alwaysThrows?: boolean;
}

interface Binding extends BindingInfo {
  /** Created by `vi.fn()`, `jest.fn()`, `spyOn(...)` or `vi.mocked(...)`. */
  mock: boolean;
  /** Set for imports from a framework module: what the local name stands for. */
  framework?: { kind: 'named'; imported: string } | { kind: 'namespace' };
  /** `const result = mockFn()`: whether `mockFn` was a mock when `result` was assigned. */
  derived?: MockState;
  /** Declared by hoisting but not reached yet: what it will be is not known. */
  pending?: boolean;
  /** A named function, followed (up to `HELPER_LEVELS` deep) when a test calls it. */
  helper?: HelperDef;
  /** `const page = { expectOk() {} }`: methods that run when called as `page.expectOk()`. */
  methods?: Map<string, HelperDef>;
  /**
   * `const expectOk = check` where `check` is declared further down: the same function, known
   * once the file is finished. Followed when a helper is looked up for good.
   */
  alias?: Binding;
  /**
   * The value a `const` holds: a plain name with an initializer. Every other binding (`let`,
   * `var`, a parameter, a destructured name) has no known value, so it is undefined.
   */
  value?: ConstValue;
}

/** A `const` binding's initializer, where it is declared, and the position of the declaration. */
interface ConstValue {
  node: AstNode;
  scope: Scope;
  pos: number;
}

class Scope {
  readonly names = new Map<string, Binding>();

  constructor(
    readonly parent?: Scope,
    /** Function bodies and the file are function scopes: `var` lands in the nearest one. */
    readonly isFunction = false,
  ) {}

  functionScope(): Scope {
    return this.isFunction || !this.parent ? this : this.parent.functionScope();
  }

  lookup(name: string): Binding | undefined {
    return this.names.get(name) ?? this.parent?.lookup(name);
  }

  /** The scope that declares `name`. */
  owner(name: string): Scope | undefined {
    return this.names.has(name) ? this : this.parent?.owner(name);
  }

  /** Is this scope `other` or inside it? */
  within(other: Scope): boolean {
    return this === other || (this.parent?.within(other) ?? false);
  }
}

/**
 * The value an object literal gives `key`: the last property written with that static key, as
 * `key: value`, `'key': value` or shorthand. A spread or a computed key after it may override it
 * (`{ actual: 1, ...other }`, `{ [name]: 1 }`), so the value is unknown: undefined.
 */
function objectProperty(object: AstNode, key: string): AstNode | undefined {
  if (object.type !== 'ObjectExpression') return undefined;
  const properties = children(object, 'properties');
  for (let i = properties.length - 1; i >= 0; i--) {
    const p = properties[i]!;
    if (p.type !== 'Property' || p['computed'] === true) return undefined;
    const k = child(p, 'key');
    if (k !== undefined && (str(k, 'name') ?? staticString(k)) === key) return p;
  }
  return undefined;
}

function patternNames(pattern: AstNode | undefined, out: string[]): void {
  if (!pattern) return;
  switch (pattern.type) {
    case 'Identifier': {
      const name = str(pattern, 'name');
      if (name) out.push(name);
      break;
    }
    case 'AssignmentPattern':
      patternNames(child(pattern, 'left'), out);
      break;
    case 'RestElement':
      patternNames(child(pattern, 'argument'), out);
      break;
    case 'TSParameterProperty':
      patternNames(child(pattern, 'parameter'), out);
      break;
    case 'ArrayPattern':
      for (const el of children(pattern, 'elements')) patternNames(el, out);
      break;
    case 'ObjectPattern':
      for (const prop of children(pattern, 'properties')) {
        patternNames(prop.type === 'Property' ? child(prop, 'value') : prop, out);
      }
      break;
    default:
      break;
  }
}

/**
 * APIs that call the function they are given. Passing a helper to anything else (`vi.fn(check)`,
 * `register(check)`) does not run it, so it does not count as running its assertions.
 */
const CALLBACK_APIS = new Set([
  'forEach',
  'map',
  'flatMap',
  'filter',
  'find',
  'findIndex',
  'findLast',
  'findLastIndex',
  'some',
  'every',
  'reduce',
  'reduceRight',
  'sort',
  'then',
  'catch',
  'finally',
  'step',
  'waitFor',
  'act',
  'poll',
]);

/**
 * Calls whose function arguments are only stored, not run: mock factories and implementations,
 * and module mock factories. Assertions written inside them do not run with the test.
 */
const DEFERRING_APIS = new Set([
  'fn',
  'spyOn',
  'mock',
  'doMock',
  'mockImplementation',
  'mockImplementationOnce',
]);

/** The name a call is made by: `run` for `run()`, `fn` for `vi.fn()`. Undefined for other callees. */
const calleeName = (call: AstNode): string | undefined => {
  const callee = child(call, 'callee');
  const c = callee ? unwrap(callee) : undefined;
  return c?.type === 'Identifier'
    ? str(c, 'name')
    : c?.type === 'MemberExpression' && c['computed'] !== true
      ? str(child(c, 'property') ?? c, 'name')
      : undefined;
};

/**
 * Whether a call stores the functions it is given instead of running them: mock factories and
 * implementations (`vi.fn(() => ...)`, `mockReturnValue(...)`). Rules that read comments inside
 * functions use it to skip the ones that may never run.
 */
export const isDeferringCall = (call: AstNode): boolean => {
  const name = calleeName(call);
  return name !== undefined && (DEFERRING_APIS.has(name) || /^(mock|stub)/.test(name));
};

/** Marks a path head that is a local declaration, so it cannot match a framework name. */
const LOCAL = '\0local:';

// ---------------------------------------------------------------------------------------------
// The collector

interface Frame {
  node: AstNode;
  name: string;
  modifier: TestModifier | undefined;
  /** Where this describe's own modifier was written. */
  loc: { line: number; col: number };
  timeout: number | undefined;
}

/** What expanding a test's code collects. */
interface ExpandOut {
  throws?: boolean;
  uses: MatcherUse[];
  timeout?: number;
  facts: AssertionFact[];
  /** Which step of the test the next check is in: calls and assignments between checks move on. */
  step: number;
  /** Where the last check ends: calls inside it (`expect(x)`) are part of it, not a step. */
  within: number;
}

type Entry =
  | {
      pos: number;
      ref: MatcherRef;
      signals: SubjectSignals;
      mock: MockState;
      /** The assertion call and the value it checks, for rules that inspect the syntax. */
      node: AstNode;
      loc: { line: number; col: number };
      subject: AstNode | undefined;
      operands?: readonly AstNode[];
      custom: boolean;
      /**
       * Counted by its name for now. If the name turns out to be a helper written in this file,
       * the helper is followed and this entry is dropped.
       */
      pendingCall?: { name: string; method?: string; scope: Scope };
      typeLevel: boolean;
      scope: Scope;
    }
  /** A reference that may run a local helper: `check()`, `page.expectOk()`, `items.forEach(check)`. */
  | {
      pos: number;
      call: string;
      method?: string;
      scope: Scope;
      def?: HelperDef | null;
      guarded?: boolean;
    }
  /** A timeout set from inside a test or a helper, applied to the test that runs it. */
  | { pos: number; timeout: number }
  /** An assignment or `++`: what a later check sees may differ from what an earlier one saw. */
  | { pos: number; mutation: true }
  | { pos: number; throws: true };

interface RawTest {
  name: string;
  /** Describe names around it. For a test declared inside a helper: relative to the helper. */
  path: string[];
  loc: { line: number; col: number };
  modifier: TestModifier | undefined;
  timeout: number | undefined;
  /** Describe frames around this test, outermost first. Their state is read when finished. */
  ancestors: Frame[];
  bodyHash: string | undefined;
  /** The body of an inline test callback, and the callback itself. */
  body: AstNode | undefined;
  fn: AstNode | undefined;
  /** Which parameter of `fn` is the test context; see `Decl.contextParam`. */
  contextParam: number;
  /** For `test('x', namedFn)`: what the name stood for, or resolved when finished. */
  fnRef: { node: AstNode; scope: Scope; def?: HelperDef | null } | undefined;
  entries: Entry[];
  /** Source order, used to number duplicates and to place tests a helper registers. */
  order: number;
  /** Declared in a helper with a parameter as its title: which parameter. */
  nameParam?: number;
  /** Declared in a helper with a parameter as its body: which parameter. */
  fnParam?: number;
  /** Returned by the helper (`return test(name, fn)`), so nothing after it runs. */
  returned?: boolean;
  /** Returned with nothing guarding it (no `if`, loop, `try` or `switch`), so what follows never runs. */
  exits?: boolean;
  /** In a `finally` block: it runs whatever the rest of the helper does. */
  inFinally?: boolean;
  /** A branch of a conditional (`ci ? test(...) : test.skip(...)`): where the conditional starts. */
  alternativeOf?: number;
}

/**
 * How deep helpers in the same file are followed from a test: a helper, the helpers it calls, and
 * theirs. Enough for a helper wrapped once or twice; deeper chains are rare and cost walk time.
 */
export const HELPER_LEVELS = 3;

/** Statements and expressions that may skip what they contain, or run it more than once. */
const GUARDS = new Set([
  'IfStatement',
  'SwitchStatement',
  'TryStatement',
  'CatchClause',
  'ForStatement',
  'ForInStatement',
  'ForOfStatement',
  'WhileStatement',
  'DoWhileStatement',
  'LogicalExpression',
  'ConditionalExpression',
  'LabeledStatement',
]);

/** A call to a function that may register tests, made where tests are declared. */
interface Invocation {
  name: string;
  scope: Scope;
  /**
   * What the name stood for at the call: a function, `null` for something known not to be one,
   * or absent for a name not declared yet (looked up when finished).
   */
  def?: HelperDef | null;
  /** Describe frames open at the call. */
  frames: Frame[];
  pos: number;
  /** The call's arguments, for helpers that take a test's title or body as a parameter. */
  args?: AstNode[];
  /** What each argument that is a name stood for at the call (see `Invocation.def`). */
  argDefs?: (HelperDef | null | undefined)[];
  loc?: { line: number; col: number };
}

interface Target {
  node: AstNode;
  entries: Entry[];
  kind: 'test' | 'helper';
  def?: HelperDef;
}

export interface SummaryCollector {
  visitor: Visitor;
  /** Call after the walk. */
  finish(source: string): TestSummary;
  /** Per-test detail for rules. Call after `finish`; it is not part of the summary. */
  facts(): TestFacts[];
  /** `vi.mock` / `jest.mock` calls that take effect, in source order. */
  mocks(): ModuleMock[];
}

export function createSummaryCollector(options: SummaryOptions = {}): SummaryCollector {
  const lattice: Lattice = createLattice(options.matchers ?? {});

  const root = new Scope();
  let scope = root;

  /**
   * Resolves a framework name through the scope it is used in: an aliased import (`test as
   * spec`) or a namespace import maps back to the framework name, and a local declaration with
   * the same name (`const check = ...`) is not the framework at all.
   */
  const norm: Norm = (path) => {
    const head = path?.[0];
    if (!path || head === undefined) return path;
    const binding = scope.lookup(head);
    if (!binding) return path; // a global: jest, vi, expect, test
    const fw = binding.framework;
    if (fw?.kind === 'named') return [fw.imported, ...path.slice(1)];
    if (fw?.kind === 'namespace') return path.length > 1 ? path.slice(1) : path;
    // vitest hands each test its own `expect` through the context: `({ expect }) => { ... }`,
    // `({ expect: check }) => ...` or `(ctx) => ctx.expect(...)`
    if (binding.testContext === true && binding.importFrom === undefined) {
      if (binding.contextProp === 'expect') return ['expect', ...path.slice(1)];
      if (binding.contextObject === true && path[1] === 'expect') {
        return ['expect', ...path.slice(2)];
      }
    }
    // other imports (bun:test, chai, ...) stay recognised by name; locals shadow the framework
    return binding.importFrom !== undefined ? path : [`${LOCAL}${head}`, ...path.slice(1)];
  };
  const finder = new AssertionFinder(
    (options.assertFunctionNames ?? []).map(globToRegExp),
    norm,
    (name) => scope.lookup(name),
    () => frameworkImports.includes('node-test'),
    (path) => {
      const binding = scope.lookup(path[0] ?? '');
      if (!binding) return 'none';
      // declared further down the file: read when reached, so decided when the file is finished
      if (binding.pending === true) return 'pending';
      const local =
        binding.helper !== undefined ||
        (path.length > 1 && binding.methods?.has(path[1] ?? '') === true);
      return local ? 'local' : 'none';
    },
    (spec) => imports.includes(spec),
  );

  const imports: string[] = [];
  const frameworkImports: TestSummary['framework'][] = [];
  const mockedModules = new Set<string>();
  const tests: RawTest[] = [];
  const invocations: Invocation[] = [];
  /** Anonymous functions that only run if something calls them: mock implementations, factories. */
  const deferredFns = new Set<AstNode>();
  /** What each of those functions holds, once walked. */
  const argDefs = new Map<AstNode, HelperDef>();
  /** Suite/file timeouts set while registering tests, applied in source order when finished. */
  const factList: TestFacts[] = [];
  const moduleMocks: ModuleMock[] = [];
  const timeoutEvents: { pos: number; frame: Frame | undefined; ms: number }[] = [];
  /** Helpers an outer name stood for before the running test body rewrote them. */
  const testRestore = new Map<
    Binding,
    {
      helper: HelperDef | undefined;
      methods: Map<string, HelperDef> | undefined;
      importFrom: string | undefined;
      framework: Binding['framework'];
    }
  >();
  let sawVi = false;
  let sawJest = false;
  let fileTimeout: number | undefined;

  const frames: Frame[] = [];
  /** Where assertions go: the innermost test or deferred function being walked. */
  const targets: Target[] = [];
  let currentTest: RawTest | undefined;
  let currentTestNode: AstNode | undefined;
  /** The scope the current test was declared in; its own bindings are inside that. */
  let currentTestOuter: Scope | undefined;
  /** Whether the current test (or a `describe` around it) switches it off. */
  const currentTestIsOff = (): boolean =>
    currentTest !== undefined &&
    [currentTest.modifier, ...currentTest.ancestors.map((f) => f.modifier)].some(
      (m) => m === 'skip' || m === 'todo' || m === 'fixme',
    );

  const addImport = (spec: string | undefined): void => {
    if (spec !== undefined && !imports.includes(spec)) imports.push(spec);
  };
  const pathOf = (node: AstNode | undefined): string[] | undefined =>
    node ? norm(memberPath(node)) : undefined;
  const nameOf = (source: string, node: AstNode): string =>
    staticString(node) ?? sourceText(source, unwrap(node));
  const push = (entry: Entry): void => {
    targets[targets.length - 1]?.entries.push(entry);
  };
  /** A reference to a name that may be a helper, remembering what it was at this point. */
  const defAt = (name: string, method?: string): HelperDef | null | undefined => {
    const binding = scope.lookup(name);
    if (!binding || binding.pending) return undefined; // not declared yet
    return (method === undefined ? binding.helper : binding.methods?.get(method)) ?? null;
  };
  const callEntry = (pos: number, name: string, method?: string): Entry => {
    const def = defAt(name, method);
    return {
      pos,
      call: name,
      ...(method === undefined ? {} : { method }),
      scope,
      ...(def !== undefined ? { def } : {}),
    };
  };
  const popTarget = (node: AstNode): void => {
    if (targets[targets.length - 1]?.node === node) targets.pop();
  };
  const pushScope = (isFunction = false): void => {
    scope = new Scope(scope, isFunction);
  };
  const popScope = (): void => {
    scope = scope.parent ?? root;
  };
  /**
   * What a name holds when the assertion at `at` runs. Only a `const` with a plain name and an
   * initializer has a known value: it is read where it is declared, and only when that comes before
   * the assertion. Everything else (`let`, `var`, parameters, destructured names) is unknown.
   */
  const valuesAt =
    (from: Scope, at: number) =>
    (name: string): readonly ValueOf[] | undefined => {
      const value = from.lookup(name)?.value;
      if (!value || value.pos >= at) return undefined;
      return [{ node: value.node, valuesOf: valuesAt(value.scope, value.pos) }];
    };

  /** The innermost function being walked that only runs when called. */
  const innermostHelper = (): Target | undefined => {
    for (let i = targets.length - 1; i >= 0; i--)
      if (targets[i]!.kind === 'helper') return targets[i];
    return undefined;
  };
  /**
   * Functions that a test declaration runs as its body by name: `test('x', body)`, with the
   * context parameter each takes. Found before the walk, and resolved lexically: only the
   * declaration the name refers to at that call is a test callback, not every function that
   * happens to share the name.
   */
  const testCallbackFns = new Map<AstNode, Set<number>>();
  /** The function a name refers to from inside `ancestors`, or undefined when it is not one. */
  /**
   * The last `name = value` written as a statement in these blocks before `before`: what a `let`
   * or `var` holds at a call (`let wrapped; wrapped = (name, fn) => test(name, fn)`).
   */
  const assignedBefore = (
    name: string,
    blocks: readonly AstNode[],
    before: number,
  ): AstNode | undefined => {
    let last: AstNode | undefined;
    for (const block of blocks) {
      if (
        block.type !== 'Program' &&
        block.type !== 'BlockStatement' &&
        block.type !== 'StaticBlock'
      ) {
        continue;
      }
      for (const stmt of children(block, 'body')) {
        if (stmt.start >= before || stmt.type !== 'ExpressionStatement') continue;
        const e = child(stmt, 'expression');
        const left = e?.type === 'AssignmentExpression' ? child(e, 'left') : undefined;
        if (str(e ?? stmt, 'operator') !== '=' || left?.type !== 'Identifier') continue;
        if (str(left, 'name') !== name) continue;
        if (!last || stmt.start > last.start) last = child(e!, 'right');
      }
    }
    return last;
  };
  const resolveFunction = (
    name: string,
    ancestors: readonly AstNode[],
    depth = 0,
    before = Number.POSITIVE_INFINITY,
  ): AstNode | undefined => {
    for (let i = ancestors.length - 1; i >= 0; i--) {
      const a = ancestors[i]!;
      if (isFunction(a)) {
        const params: string[] = [];
        for (const param of children(a, 'params')) patternNames(param, params);
        if (params.includes(name)) return undefined; // shadowed by a parameter
      }
      if (a.type !== 'Program' && a.type !== 'BlockStatement' && a.type !== 'StaticBlock') continue;
      for (const raw of children(a, 'body')) {
        const stmt =
          raw.type === 'ExportNamedDeclaration' ? (child(raw, 'declaration') ?? raw) : raw;
        if (stmt.type === 'FunctionDeclaration') {
          const id = child(stmt, 'id');
          if (id && str(id, 'name') === name) return stmt;
        } else if (stmt.type === 'VariableDeclaration') {
          for (const d of children(stmt, 'declarations')) {
            const id = child(d, 'id');
            if (id?.type !== 'Identifier' || str(id, 'name') !== name) continue;
            // a `let` or `var` holds what was last assigned to it before the call
            const assigned =
              str(stmt, 'kind') === 'const'
                ? undefined
                : assignedBefore(name, ancestors.slice(i), before);
            const init = assigned ?? child(d, 'init');
            const fn = init ? unwrap(init) : undefined;
            // `const alias = wrapped`: the function the other name holds, from where it is declared
            if (fn?.type === 'Identifier' && depth < 4) {
              return resolveFunction(
                str(fn, 'name') ?? '',
                ancestors.slice(0, i + 1),
                depth + 1,
                assigned ? assigned.start : before,
              );
            }
            return fn && isFunction(fn) ? fn : undefined;
          }
        }
      }
    }
    return undefined;
  };
  /** The name a call's callee starts from: `test` in `test.each(rows)('x', body)`. */
  const calleeHead = (call: AstNode): string | undefined => {
    let n: AstNode | undefined = child(call, 'callee');
    for (let guard = 0; n && guard < 20; guard++) {
      n = unwrap(n);
      if (n.type === 'Identifier') return str(n, 'name');
      if (n.type === 'MemberExpression') n = child(n, 'object');
      else if (n.type === 'CallExpression') n = child(n, 'callee');
      else return undefined;
    }
    return undefined;
  };
  /** Whether a name is redeclared inside a function or block around a call (not at file level). */
  const shadowed = (name: string, ancestors: readonly AstNode[]): boolean => {
    for (const a of ancestors) {
      if (isFunction(a)) {
        const params: string[] = [];
        for (const param of children(a, 'params')) patternNames(param, params);
        if (params.includes(name)) return true;
      }
      if (a.type !== 'BlockStatement' && a.type !== 'StaticBlock') continue;
      for (const stmt of children(a, 'body')) {
        if (stmt.type === 'FunctionDeclaration' || stmt.type === 'ClassDeclaration') {
          const id = child(stmt, 'id');
          if (id && str(id, 'name') === name) return true;
        } else if (stmt.type === 'VariableDeclaration') {
          for (const d of children(stmt, 'declarations')) {
            const names: string[] = [];
            patternNames(child(d, 'id'), names);
            if (names.includes(name)) return true;
          }
        }
      }
    }
    return false;
  };
  /**
   * For a function that declares a test with one of its parameters as the body
   * (`function wrapped(name, fn) { return test(name, fn) }`): which parameter, and which parameter
   * of that body is the test context. Empty for any other function.
   */
  const wrapperSlots = new Map<AstNode, { fnParam: number; contextParam: number }[]>();
  const slotsOf = (fn: AstNode): { fnParam: number; contextParam: number }[] => {
    const known = wrapperSlots.get(fn);
    if (known) return known;
    const params = children(fn, 'params').map((p) =>
      p.type === 'Identifier' ? (str(p, 'name') ?? '') : '',
    );
    const slots: { fnParam: number; contextParam: number }[] = [];
    wrapperSlots.set(fn, slots);
    const visit = (n: AstNode): void => {
      if (n.type === 'CallExpression') {
        const decl = parseDecl(n, norm, params);
        const ref = decl?.kind === 'test' && decl.fnRef ? str(decl.fnRef, 'name') : undefined;
        const i = ref !== undefined ? params.indexOf(ref) : -1;
        if (decl && i >= 0) slots.push({ fnParam: i, contextParam: decl.contextParam });
      }
      for (const key in n) {
        if (key === 'type' || key === 'start' || key === 'end') continue;
        const value = n[key];
        if (Array.isArray(value)) {
          for (const item of value) if (isNode(item)) visit(item);
        } else if (isNode(value)) visit(value);
      }
    };
    const body = child(fn, 'body');
    if (body) visit(body);
    return slots;
  };
  /** Test bodies passed inline to a wrapper: `wrapped('x', () => { ... })`. */
  const wrapperCallbacks = new Set<AstNode>();
  const markCallback = (fn: AstNode, contextParam: number): void => {
    const seen = testCallbackFns.get(fn) ?? new Set<number>();
    seen.add(contextParam);
    testCallbackFns.set(fn, seen);
  };
  const collectTestCallbacks = (node: AstNode, ancestors: AstNode[]): void => {
    if (isTypeOnly(node)) return;
    if (node.type === 'CallExpression') {
      // wrapped('x', () => { ... }) or wrapped('x', body): found before the walk, so a wrapper
      // declared further down still gets its bodies read, with their context parameter
      const callee = child(node, 'callee');
      const c = callee ? unwrap(callee) : undefined;
      const wrapper =
        c?.type === 'Identifier'
          ? resolveFunction(str(c, 'name') ?? '', ancestors, 0, node.start)
          : undefined;
      const args = children(node, 'arguments');
      for (const slot of wrapper ? slotsOf(wrapper) : []) {
        const arg = args[slot.fnParam] ? unwrap(args[slot.fnParam]!) : undefined;
        if (arg && isFunction(arg)) {
          deferredFns.add(arg);
          wrapperCallbacks.add(arg);
          markCallback(arg, slot.contextParam);
        } else if (arg?.type === 'Identifier') {
          const target = resolveFunction(str(arg, 'name') ?? '', ancestors, 0, node.start);
          if (target) {
            wrapperCallbacks.add(target);
            markCallback(target, slot.contextParam);
          }
        }
      }
      const head = calleeHead(node);
      // `function f(test) { test('x', body) }`: `test` there is whatever was passed in
      const decl =
        head !== undefined && shadowed(head, ancestors) ? undefined : parseDecl(node, norm);
      if (decl && decl.kind !== 'describe' && decl.fnRef) {
        const name = str(decl.fnRef, 'name');
        const target = name ? resolveFunction(name, ancestors) : undefined;
        if (target) {
          // one function can be registered in several forms (`test('a', body)` and
          // `test.each(rows)('b', body)`); a parameter that is the context in any of them is one
          const seen = testCallbackFns.get(target) ?? new Set<number>();
          seen.add(decl.contextParam);
          testCallbackFns.set(target, seen);
        }
      }
    }
    ancestors.push(node);
    for (const key in node) {
      if (key === 'type' || key === 'start' || key === 'end') continue;
      const value = node[key];
      if (Array.isArray(value)) {
        for (const item of value) if (isNode(item)) collectTestCallbacks(item, ancestors);
      } else if (isNode(value)) collectTestCallbacks(value, ancestors);
    }
    ancestors.pop();
  };
  /**
   * The names a context parameter introduces, and where each came from: a property of the context
   * (`{ expect }`, `{ expect: check }`) or the whole object (`ctx`).
   */
  const contextNames = (param: AstNode): Map<string, string | undefined> => {
    const out = new Map<string, string | undefined>();
    const target = param.type === 'AssignmentPattern' ? child(param, 'left') : param;
    if (!target) return out;
    if (target.type === 'Identifier') {
      const name = str(target, 'name');
      if (name) out.set(name, undefined);
    } else if (target.type === 'ObjectPattern') {
      for (const prop of children(target, 'properties')) {
        if (prop.type !== 'Property' || prop['computed'] === true) continue;
        const key = child(prop, 'key');
        const keyName = key ? (str(key, 'name') ?? staticString(key)) : undefined;
        let value = child(prop, 'value');
        if (value?.type === 'AssignmentPattern') value = child(value, 'left');
        const local = value?.type === 'Identifier' ? str(value, 'name') : undefined;
        if (keyName && local) out.set(local, keyName);
      }
    }
    return out;
  };
  const bindParams = (fn: AstNode): void => {
    const params = children(fn, 'params');
    const contextParams: ReadonlySet<number> | undefined =
      currentTest !== undefined && currentTest.fn === fn
        ? new Set([currentTest.contextParam])
        : testCallbackFns.get(fn);
    params.forEach((param, index) => {
      const names: string[] = [];
      patternNames(param, names);
      const context = contextParams?.has(index) === true ? contextNames(param) : undefined;
      for (const name of names) {
        const isContext = context?.has(name) === true;
        const prop = context?.get(name);
        scope.names.set(name, {
          mock: false,
          param: true,
          ...(isContext
            ? {
                testContext: true,
                ...(prop === undefined ? { contextObject: true } : { contextProp: prop }),
              }
            : {}),
        });
      }
    });
  };

  /**
   * Whether a name is a mock, as of right now.
   *
   * Known limit: an assertion inside a helper is read where the helper is written, not where it
   * is called. `let fn = vi.fn(); function check() { expect(fn)... }` followed by a test that
   * does `fn = realFn; check()` still reports a mock. Only `subjectIsMock` is affected, never
   * which assertions exist, because doing it exactly needs the state of every outer variable at
   * every call site.
   */
  const mockStateOf = (binding: Binding | undefined): MockState => {
    if (!binding) return NOT_MOCK;
    if (binding.mock) return { mock: true, imports: [] };
    const imported = binding.importFrom !== undefined ? [binding.importFrom] : [];
    const derived = binding.derived;
    return derived
      ? { mock: derived.mock, imports: [...imported, ...derived.imports] }
      : { mock: false, imports: imported };
  };

  /** What a value is, taken from its initializer or the right-hand side of an assignment. */
  const bindingFrom = (
    valueRaw: AstNode | undefined,
  ): Pick<Binding, 'mock' | 'derived' | 'helper' | 'methods' | 'alias'> => {
    if (!valueRaw) return { mock: false };
    const value = unwrap(valueRaw);
    const signals = subjectSignals(value, norm);
    const call = value.type === 'AwaitExpression' ? child(value, 'argument') : value;
    const inner = call ? unwrap(call) : undefined;
    const factory = inner?.type === 'CallExpression' ? pathOf(child(inner, 'callee')) : undefined;
    if ((factory && MOCK_FACTORIES.has(factory.join('.'))) || signals.viaMock)
      return { mock: true };
    const out: ReturnType<typeof bindingFrom> = { mock: false };
    if (signals.root) {
      const source = scope.lookup(signals.root);
      out.derived = mockStateOf(source);
      // `check = noop` is the same function: it keeps what `noop` runs
      if (value.type === 'Identifier' && source) {
        if (source.helper) out.helper = source.helper;
        if (source.methods) out.methods = source.methods;
        // not read yet: keep the identity, so what it turns out to be is found when finished
        if (source.pending === true) out.alias = source;
      }
    }
    return out;
  };

  const keyName = (key: AstNode): string | undefined => str(key, 'name') ?? staticString(key);

  /**
   * `test.skip()` / `test.fixme()` (or with `true`) directly in a test body skips that test
   * at run time. Anything conditional or nested in other control flow is not certain.
   */
  const runtimeSkip = (call: AstNode, joined: string, ctx: WalkContext): void => {
    if (joined !== 'test.skip' && joined !== 'test.fixme') return;
    const args = children(call, 'arguments');
    const first = args[0] ? unwrap(args[0]) : undefined;
    if (
      args.length > 0 &&
      !(args.length === 1 && first?.type === 'Literal' && first.value === true)
    ) {
      return;
    }
    const at = ctx.ancestors.length - 1;
    if (ctx.ancestors[at]?.type !== 'ExpressionStatement') return;
    // a body handed to a wrapper: kept on the body, and given to the test the call registers
    const top = targets[targets.length - 1];
    if (!currentTest && top?.kind === 'helper' && top.def && wrapperCallbacks.has(top.def.node)) {
      for (let i = at - 1; i >= 0; i--) {
        const a = ctx.ancestors[i]!;
        if (a === top.def.node) break;
        if (a.type !== 'BlockStatement') return;
      }
      const mod = pickModifier(
        [top.def.modifier, joined.slice(5) as TestModifier].filter(
          (m): m is TestModifier => m !== undefined,
        ),
      );
      if (mod) top.def.modifier = mod;
      return;
    }
    if (!currentTest) return;
    // only plain blocks and functions between the test declaration and the call
    for (let i = at - 1; i >= 0; i--) {
      const a = ctx.ancestors[i]!;
      if (a === currentTestNode) break;
      if (a.type !== 'BlockStatement' && !isFunction(a) && a.type !== 'CallExpression') return;
      if (a.type === 'CallExpression' && a !== currentTestNode) return;
    }
    currentTest.modifier = pickModifier(
      [currentTest.modifier, joined.slice(5) as TestModifier].filter(
        (m): m is TestModifier => m !== undefined,
      ),
    );
  };

  const timeoutCall = (call: AstNode, path: string[]): void => {
    const args = children(call, 'arguments');
    const joined = path.join('.');
    let ms: number | undefined;
    if (joined === 'jest.setTimeout' || joined === 'test.setTimeout' || joined === 'vi.setConfig') {
      const a = args[0] ? unwrap(args[0]) : undefined;
      if (a?.type === 'ObjectExpression') {
        for (const prop of children(a, 'properties')) {
          const key = child(prop, 'key');
          const value = child(prop, 'value');
          if (key && value && keyName(key) === 'testTimeout') ms = staticNumber(value);
        }
      } else if (a) {
        ms = staticNumber(a);
      }
    } else if (joined === 'test.describe.configure') {
      const a = args[0] ? unwrap(args[0]) : undefined;
      for (const prop of a ? children(a, 'properties') : []) {
        const key = child(prop, 'key');
        const value = child(prop, 'value');
        if (key && value && keyName(key) === 'timeout') ms = staticNumber(value);
      }
    }
    if (ms === undefined) return;
    // Inside a test or a helper it is an effect of running that code, applied where it runs.
    if (targets.length > 0) push({ pos: call.start, timeout: ms });
    // Suite configuration applies to the whole suite wherever it appears, and the last call wins.
    else timeoutEvents.push({ pos: call.start, frame: frames[frames.length - 1], ms });
  };

  const fnRefOf = (node: AstNode): NonNullable<RawTest['fnRef']> => {
    const def = defAt(str(node, 'name') ?? '');
    return { node, scope, ...(def !== undefined ? { def } : {}) };
  };
  const invocationOf = (name: string, pos: number): Invocation => {
    const def = defAt(name);
    return { name, scope, frames: [...frames], pos, ...(def !== undefined ? { def } : {}) };
  };

  const recordAssertion = (node: AstNode, found: Assertion, ctx: WalkContext): void => {
    const signals = subjectSignals(found.subject, norm);
    push({
      pos: node.start,
      ref: found.ref,
      signals,
      mock: signals.root ? mockStateOf(scope.lookup(signals.root)) : NOT_MOCK,
      node,
      loc: ctx.loc(node.start),
      subject: found.subject,
      ...(found.operands ? { operands: found.operands } : {}),
      custom: found.custom === true,
      ...(found.pendingCall ? { pendingCall: { ...found.pendingCall, scope } } : {}),
      typeLevel: found.typeLevel === true,
      scope,
    });
  };

  const onCall = (node: AstNode, ctx: WalkContext): void => {
    const callee = child(node, 'callee');
    const calleePath = pathOf(callee);

    if (calleePath) {
      const joined = calleePath.join('.');
      if (joined === 'require') addImport(staticString(children(node, 'arguments')[0] ?? node));
      if (MODULE_MOCKS.has(joined)) {
        const spec = children(node, 'arguments')[0];
        const s = spec ? staticString(spec) : undefined;
        // vi.mock is hoisted to the top of the file; vi.doMock only acts when it runs
        const neverRuns = joined.endsWith('doMock') && innermostHelper() !== undefined;
        if (s !== undefined && !neverRuns) {
          mockedModules.add(s);
          const factory = children(node, 'arguments')[1];
          moduleMocks.push({
            spec: s,
            loc: ctx.loc(node.start),
            node,
            ...(factory ? { factory: unwrap(factory) } : {}),
          });
        }
      }
      if (calleePath[0] === 'vi') sawVi = true;
      if (calleePath[0] === 'jest') sawJest = true;
      timeoutCall(node, calleePath);
      runtimeSkip(node, joined, ctx);
    }

    // vi.fn(() => ...), .mockImplementation(() => ...), vi.mock('x', () => ...): stored, not run
    const calleeNode = callee ? unwrap(callee) : undefined;
    const calleeLast =
      calleeNode?.type === 'Identifier'
        ? str(calleeNode, 'name')
        : calleeNode?.type === 'MemberExpression' && calleeNode['computed'] !== true
          ? str(child(calleeNode, 'property') ?? calleeNode, 'name')
          : undefined;
    if (calleeLast && DEFERRING_APIS.has(calleeLast)) {
      for (const arg of children(node, 'arguments')) {
        const a = unwrap(arg);
        if (isFunction(a)) deferredFns.add(a);
      }
    }

    // describe / test declarations (not nested inside a test body)
    if (!currentTest) {
      const helper = targets[targets.length - 1]?.kind === 'helper' ? innermostHelper() : undefined;
      const helperParams: string[] = [];
      for (const param of helper?.def ? children(helper.def.node, 'params') : []) {
        patternNames(param, helperParams);
      }
      const decl = parseDecl(node, norm, helper?.def ? helperParams : undefined);
      if (decl) {
        const name = nameOf(ctx.source, decl.nameNode);
        const mod = pickModifier(decl.modifiers);
        if (decl.kind === 'describe') {
          frames.push({
            node,
            name,
            modifier: mod,
            loc: ctx.loc(node.start),
            timeout: decl.timeout,
          });
          // describe('s', register): the tests register() declares belong under 's'
          if (decl.fnRef && !helper) {
            invocations.push(invocationOf(str(decl.fnRef, 'name') ?? '', node.start));
          }
        } else {
          const entries: Entry[] = [];
          const base = helper?.def?.frameBase ?? 0;
          const raw: RawTest = {
            name,
            path: frames.slice(base).map((f) => f.name),
            loc: ctx.loc(node.start),
            modifier: mod,
            timeout: decl.timeout,
            ancestors: frames.slice(base),
            bodyHash: decl.fn ? hashNode(child(decl.fn, 'body')) : undefined,
            body: decl.fn ? child(decl.fn, 'body') : undefined,
            fn: decl.fn,
            contextParam: decl.contextParam,
            fnRef: decl.fnRef ? fnRefOf(decl.fnRef) : undefined,
            entries,
            order: node.start,
          };
          if (helper?.def) {
            // the parameter positions, not names: a destructured parameter has no single name
            const position = (n: AstNode | undefined): number | undefined => {
              const u = n ? unwrap(n) : undefined;
              if (u?.type !== 'Identifier') return undefined;
              const i = children(helper.def!.node, 'params').findIndex(
                (p) => p.type === 'Identifier' && str(p, 'name') === str(u, 'name'),
              );
              return i < 0 ? undefined : i;
            };
            const nameParam = position(decl.nameNode);
            const fnParam = position(decl.fnRef);
            if (nameParam !== undefined) raw.nameParam = nameParam;
            if (fnParam !== undefined) raw.fnParam = fnParam;
            // `ci ? test(name, fn) : test.skip(name, fn)`: the branches are alternatives, and
            // they exit the helper only when the conditional does
            let at = ctx.ancestors.length - 1;
            let exiting: AstNode = node;
            while (ctx.ancestors[at]?.type === 'ConditionalExpression') {
              raw.alternativeOf = ctx.ancestors[at]!.start;
              exiting = ctx.ancestors[at]!;
              at--;
            }
            const parent = ctx.ancestors[at];
            if (
              parent?.type === 'ReturnStatement' ||
              (parent && isFunction(parent) && child(parent, 'body') === exiting)
            ) {
              raw.returned = true;
            }
            // what lies between the registration and the helper's own function
            const top = ctx.ancestors.lastIndexOf(helper.def.node);
            let guarded = raw.alternativeOf !== undefined;
            for (let k = Math.max(top, 0) + 1; k < ctx.ancestors.length; k++) {
              const a = ctx.ancestors[k]!;
              const inner = ctx.ancestors[k + 1] ?? node;
              if (a.type === 'TryStatement' && child(a, 'finalizer') === inner)
                raw.inFinally = true;
              if (GUARDS.has(a.type)) guarded = true;
            }
            if (raw.returned && !guarded && !raw.inFinally) raw.exits = true;
          }
          // a function that registers tests only does so where it is called
          if (helper?.def) helper.def.templates.push(raw);
          else tests.push(raw);
          currentTest = raw;
          currentTestNode = node;
          currentTestOuter = scope;
          targets.push({ node, entries, kind: 'test' });
        }
        return;
      }
    }

    // assertions
    const found = finder.find(node);
    if (found) {
      recordAssertion(node, found, ctx);
      // a name declared further down may turn out to be a helper that is followed instead
      if (!found.pendingCall) return;
    }

    if (!callee) return;
    const c = unwrap(callee);

    // a call where tests are declared may register tests: shared suites, `register()`,
    // and `[a, b].forEach(register)`
    if (targets.length === 0) {
      if (c.type === 'Identifier') {
        const call = invocationOf(str(c, 'name') ?? '', node.start);
        const args = children(node, 'arguments');
        call.args = args;
        call.loc = ctx.loc(node.start);
        // a body passed by name is the function the name holds now, not after later assignments
        call.argDefs = args.map((a) => {
          const u = unwrap(a);
          return u.type === 'Identifier' ? defAt(str(u, 'name') ?? '') : undefined;
        });
        invocations.push(call);
      } else if (c.type === 'MemberExpression' && c['computed'] !== true) {
        const property = child(c, 'property');
        const method = property ? str(property, 'name') : undefined;
        if (method && CALLBACK_APIS.has(method)) {
          for (const arg of children(node, 'arguments')) {
            const a = unwrap(arg);
            if (a.type === 'Identifier')
              invocations.push(invocationOf(str(a, 'name') ?? '', a.start));
          }
        }
      }
    }

    // references that may run a local helper
    if (targets.length === 0) return;
    let calleeName: string | undefined;
    if (c.type === 'Identifier') {
      calleeName = str(c, 'name');
      const entry = callEntry(node.start, calleeName ?? '');
      if ('call' in entry && guardedInTest(ctx, node)) entry.guarded = true;
      push(entry); // check()
    } else if (c.type === 'MemberExpression' && c['computed'] !== true) {
      const object = child(c, 'object');
      const property = child(c, 'property');
      calleeName = property ? str(property, 'name') : undefined;
      const objectName =
        object && unwrap(object).type === 'Identifier' ? str(unwrap(object), 'name') : undefined;
      if (objectName && calleeName) {
        push(callEntry(node.start, objectName, calleeName)); // page.expectOk()
      }
    }
    // a helper passed to an API that calls it: items.forEach(check), waitFor(check)
    if (calleeName && CALLBACK_APIS.has(calleeName)) {
      for (const arg of children(node, 'arguments')) {
        const a = unwrap(arg);
        if (a.type === 'Identifier') push(callEntry(a.start, str(a, 'name') ?? ''));
      }
    }
  };

  const enterFunction = (node: AstNode): void => {
    // a callback of a mock factory or mock implementation only runs if something calls the mock
    if (deferredFns.has(node)) argDefs.set(node, deferFunction(node));
    pushScope(true);
    bindParams(node);
  };

  /**
   * Declarations are hoisted: their names exist from the top of their scope, so an earlier use
   * refers to them (and not to an outer name or the framework), though what they hold is not
   * known until the declaration is reached.
   */
  const hoistDeclarations = (body: AstNode[]): void => {
    const declare = (owner: Scope, name: string): void => {
      if (!owner.names.has(name)) owner.names.set(name, { mock: false, pending: true });
    };
    for (const statement of body) {
      const declaration =
        statement.type === 'ExportNamedDeclaration' || statement.type === 'ExportDefaultDeclaration'
          ? child(statement, 'declaration')
          : statement;
      if (!declaration) continue;
      if (declaration.type === 'FunctionDeclaration' || declaration.type === 'ClassDeclaration') {
        const id = child(declaration, 'id');
        const name = id ? str(id, 'name') : undefined;
        if (name) declare(scope, name);
      } else if (declaration.type === 'VariableDeclaration') {
        const owner = str(declaration, 'kind') === 'var' ? scope.functionScope() : scope;
        for (const d of children(declaration, 'declarations')) {
          const names: string[] = [];
          patternNames(child(d, 'id'), names);
          for (const name of names) declare(owner, name);
        }
      }
    }
  };

  /** A function value that is stored, not run: its body must not count for the enclosing test. */
  const deferFunction = (node: AstNode): HelperDef => {
    const def: HelperDef = {
      node,
      entries: [],
      templates: [],
      frameBase: frames.length,
      outer: scope,
    };
    targets.push({ node, entries: def.entries, kind: 'helper', def });
    return def;
  };

  /**
   * Replace what a local name stands for. An assignment inside a function that has not run yet
   * must not change a binding from outside it: that effect belongs to the call, which we do not
   * follow.
   */
  const reassign = (
    name: string,
    next: Pick<Binding, 'mock' | 'derived' | 'helper' | 'methods' | 'importFrom' | 'framework'>,
    /** The deferred function the assignment is written in, if any. */
    enclosing: Target | undefined,
  ): void => {
    const owner = scope.owner(name);
    const binding = owner?.names.get(name);
    if (!owner || !binding) return;
    if (enclosing?.def && enclosing.def.outer.within(owner)) return;
    // a skipped test never runs, so it changes nothing outside itself
    if (currentTestOuter?.within(owner) && currentTestIsOff()) return;
    // a later test is declared before this one runs: it sees the function as written
    if (currentTest && currentTestOuter?.within(owner) && !testRestore.has(binding)) {
      testRestore.set(binding, {
        helper: binding.helper,
        methods: binding.methods,
        importFrom: binding.importFrom,
        framework: binding.framework,
      });
    }
    // a `let` bound from require('chai') is mutable: once replaced, it is no longer chai
    // what it is replaced with is installed below, as for any other name
    if (binding.importFrom !== undefined) {
      delete binding.importFrom;
      delete binding.framework;
    }
    if (next.importFrom !== undefined) binding.importFrom = next.importFrom;
    if (next.framework) binding.framework = next.framework;
    binding.mock = next.mock;
    if (next.derived) binding.derived = next.derived;
    else delete binding.derived;
    if (next.helper) binding.helper = next.helper;
    else delete binding.helper;
    if (next.methods) binding.methods = next.methods;
    else delete binding.methods;
  };

  /** What keeps a new value chai's: another `require` of it, or a name that already is. */
  const chaiFrom = (value: AstNode): Pick<Binding, 'importFrom' | 'framework'> => {
    const node = unwrap(value);
    if (node.type === 'Identifier') {
      const source = scope.lookup(str(node, 'name') ?? '');
      return source?.importFrom === 'chai' && source.framework
        ? { importFrom: 'chai', framework: source.framework }
        : {};
    }
    const external = moduleOf(value);
    if (external?.spec !== 'chai') return {};
    if (external.member === undefined) {
      return { importFrom: 'chai', framework: { kind: 'namespace' } };
    }
    return external.member === 'expect'
      ? { importFrom: 'chai', framework: { kind: 'named', imported: 'expect' } }
      : {};
  };

  /** The CommonJS `require`, unless a local binding of that name shadows it. */
  const isRequireCallee = (callee: AstNode): boolean =>
    memberPath(callee)?.join('.') === 'require' && scope.lookup('require') === undefined;

  /** `require('vitest')` and friends, as the value of a declaration. */
  const fwModuleName = (initRaw: AstNode | undefined): string | undefined => {
    const init = initRaw ? unwrap(initRaw) : undefined;
    if (init?.type !== 'CallExpression') return undefined;
    const callee = child(init, 'callee');
    if (!callee || !isRequireCallee(callee)) return undefined;
    const spec = children(init, 'arguments')[0];
    const name = spec ? staticString(spec) : undefined;
    return name !== undefined && FRAMEWORK_MODULES[name] ? name : undefined;
  };
  const frameworkFromRequire = (
    initRaw: AstNode | undefined,
  ): TestSummary['framework'] | undefined => {
    const name = fwModuleName(initRaw);
    return name === undefined ? undefined : FRAMEWORK_MODULES[name];
  };

  const moduleOf = (
    initRaw: AstNode | undefined,
  ): { spec: string; member?: string } | undefined => {
    let init = initRaw ? unwrap(initRaw) : undefined;
    let member: string | undefined;
    if (init?.type === 'MemberExpression' && init['computed'] !== true) {
      member = str(child(init, 'property') ?? init, 'name');
      const object = child(init, 'object');
      init = object ? unwrap(object) : undefined;
    }
    let spec: string | undefined;
    if (init?.type === 'CallExpression') {
      const callee = child(init, 'callee');
      const arg = children(init, 'arguments')[0];
      if (callee && isRequireCallee(callee) && arg) spec = staticString(arg);
    } else if (init?.type === 'Identifier') {
      const b = scope.lookup(str(init, 'name') ?? '');
      if (b?.importFrom === 'chai' && b.framework?.kind === 'namespace') spec = 'chai';
    }
    return spec === undefined ? undefined : { spec, ...(member === undefined ? {} : { member }) };
  };

  /** `require('node:assert')` and friends, as the value of a declaration. */
  const assertFromRequire = (initRaw: AstNode | undefined): { strict: boolean } | undefined => {
    if (!initRaw) return undefined;
    let init = unwrap(initRaw);
    let strict = false;
    // require('node:assert').strict
    if (init.type === 'MemberExpression' && init['computed'] !== true) {
      const property = child(init, 'property');
      const object = child(init, 'object');
      if (property && str(property, 'name') === 'strict' && object) {
        strict = true;
        init = unwrap(object);
      }
    }
    if (init.type !== 'CallExpression') return undefined;
    const callee = child(init, 'callee');
    const spec = children(init, 'arguments')[0];
    const moduleName = spec ? staticString(spec) : undefined;
    if (!callee || !isRequireCallee(callee) || moduleName === undefined) {
      return undefined;
    }
    if (ASSERT_STRICT_MODULES.has(moduleName)) return { strict: true };
    return ASSERT_MODULES.has(moduleName) ? { strict } : undefined;
  };

  /** Imports are hoisted: they bind before any code in the file runs. */
  const registerImport = (node: AstNode): void => {
    const src = child(node, 'source');
    const spec = src ? staticString(src) : undefined;
    if (spec === undefined || str(node, 'importKind') === 'type') return;
    addImport(spec);
    const framework = FRAMEWORK_MODULES[spec];
    if (framework) frameworkImports.push(framework);
    const isAssert = ASSERT_MODULES.has(spec);
    const isStrictAssert = ASSERT_STRICT_MODULES.has(spec);
    for (const s of children(node, 'specifiers')) {
      const local = child(s, 'local');
      const name = local ? str(local, 'name') : undefined;
      if (!name) continue;
      const binding: Binding = { mock: false, importFrom: spec };
      root.names.set(name, binding);
      const imported = child(s, 'imported');
      const importedName = imported ? (str(imported, 'name') ?? staticString(imported)) : undefined;

      // chai's `expect`, under another name (`expect as check`) or through the namespace
      // (`chai.expect(...)`), is `expect`; the file's framework is still whatever runs it
      if (spec === 'chai') {
        if (s.type === 'ImportSpecifier' && importedName === 'expect') {
          binding.framework = { kind: 'named', imported: 'expect' };
        } else if (s.type !== 'ImportSpecifier') binding.framework = { kind: 'namespace' };
      }
      if (framework) {
        if (s.type === 'ImportNamespaceSpecifier') binding.framework = { kind: 'namespace' };
        else if (s.type === 'ImportDefaultSpecifier') {
          binding.framework = { kind: 'named', imported: 'test' };
        } else if (importedName) binding.framework = { kind: 'named', imported: importedName };
      }
      // riteway's `assert`, under any name: a call of it is an assertion
      if ((spec === 'riteway' || spec.startsWith('riteway/')) && importedName === 'assert') {
        binding.assert = { kind: 'named', imported: 'ok', strict: false };
      }
      if (isAssert || isStrictAssert) {
        if (s.type === 'ImportSpecifier' && importedName === 'strict') {
          binding.assert = { kind: 'namespace', strict: true };
        } else if (s.type === 'ImportSpecifier' && importedName) {
          binding.assert = { kind: 'named', imported: importedName, strict: isStrictAssert };
        } else {
          binding.assert = { kind: 'namespace', strict: isStrictAssert };
        }
      }
    }
  };

  /** `stream({ handler: (job) => { expect(job.id)... } })` */
  const handedToCall = (ancestors: readonly AstNode[]): boolean => {
    let i = ancestors.length - 1;
    while (
      i > 0 &&
      (ancestors[i]!.type === 'ObjectExpression' || ancestors[i]!.type === 'Property')
    )
      i--;
    const call = ancestors[i];
    if (call?.type !== 'CallExpression' && call?.type !== 'NewExpression') return false;
    return calleeName(call) !== undefined && !isDeferringCall(call);
  };

  /**
   * The function whose body is the running test: an inline callback, or a named function that
   * was passed to the test by reference (`test('x', body)`), which is walked as a deferred helper.
   */
  const testBodyOf = (): AstNode | undefined => {
    const top = targets[targets.length - 1];
    if (currentTest?.fn && top?.kind === 'test') return currentTest.fn;
    if (top?.kind === 'helper' && top.def && testCallbackFns.has(top.def.node)) return top.def.node;
    return undefined;
  };

  /**
   * Whether a block leaves its enclosing statement by `return`, `break` or `continue` (not in a
   * nested function). A `break` or `continue` that ends at a loop, `switch` or label inside the
   * block stays in it.
   */
  const leavesBlock = (
    node: AstNode,
    inside: { loop: boolean; breakable: boolean; labels: readonly string[] } = {
      loop: false,
      breakable: false,
      labels: [],
    },
  ): boolean => {
    if (node.type === 'ReturnStatement') return true;
    if (node.type === 'BreakStatement' || node.type === 'ContinueStatement') {
      const target = child(node, 'label');
      const label = target ? str(target, 'name') : undefined;
      if (label !== undefined) return !inside.labels.includes(label);
      return node.type === 'BreakStatement' ? !inside.breakable : !inside.loop;
    }
    if (isFunction(node)) return false;
    const loop = /^(For|ForIn|ForOf|While|DoWhile)Statement$/.test(node.type);
    const label = node.type === 'LabeledStatement' ? str(child(node, 'label')!, 'name') : undefined;
    const within = {
      loop: inside.loop || loop,
      breakable: inside.breakable || loop || node.type === 'SwitchStatement',
      labels: label === undefined ? inside.labels : [...inside.labels, label],
    };
    for (const key in node) {
      if (key === 'type' || key === 'start' || key === 'end') continue;
      const value = node[key];
      if (Array.isArray(value)) {
        if (value.some((item) => isNode(item) && leavesBlock(item, within))) return true;
      } else if (isNode(value) && leavesBlock(value, within)) return true;
    }
    return false;
  };

  /** Whether an `if` in the test's own body decides this node runs, outside any `catch`. */
  const guardedInTest = (ctx: WalkContext, node: AstNode): boolean => {
    const body = testBodyOf();
    if (!body) return false;
    let guarded = false;
    let inner = node;
    for (let i = ctx.ancestors.length - 1; i >= 0; i--) {
      const a = ctx.ancestors[i]!;
      if (a.type === 'CatchClause') return false;
      // a throw inside a try with a handler may be swallowed, so it does not reach the test
      if (a.type === 'TryStatement' && child(a, 'handler') && child(a, 'block') === inner) {
        return false;
      }
      // a `finally` that returns (or breaks out) discards the throw whatever the try did
      const finalizer = a.type === 'TryStatement' ? child(a, 'finalizer') : undefined;
      if (finalizer && leavesBlock(finalizer)) return false;
      if (a === body) return guarded;
      if (isFunction(a)) return false;
      const test = a.type === 'IfStatement' ? child(a, 'test') : undefined;
      if (test && test !== inner && !/\bprocess\b|import\.meta/.test(sourceText(ctx.source, test)))
        guarded = true;
      inner = a;
    }
    return false;
  };

  const visitor: Visitor = {
    ThrowStatement(node, ctx) {
      if (guardedInTest(ctx, node)) push({ pos: node.start, throws: true });
      const top = targets[targets.length - 1];
      const fn = top?.kind === 'helper' ? top.def?.node : undefined;
      const body = fn ? child(fn, 'body') : undefined;
      // a body that is only this throw cannot return normally; a generator's body never runs when
      // called, and an async one turns the throw into a rejection, so neither counts
      if (
        top?.def &&
        fn &&
        body &&
        fn['async'] !== true &&
        fn['generator'] !== true &&
        children(body, 'body').length === 1 &&
        children(body, 'body')[0] === node
      ) {
        top.def.alwaysThrows = true;
      }
    },
    ExportNamedDeclaration(node) {
      const src = child(node, 'source');
      if (src) addImport(staticString(src));
    },
    ExportAllDeclaration(node) {
      const src = child(node, 'source');
      if (src) addImport(staticString(src));
    },
    ImportExpression(node) {
      const src = child(node, 'source');
      if (src) addImport(staticString(src));
    },

    CallExpression: onCall,
    // a chai assertion that is a property and not a call: `expect(x).to.be.true;`
    MemberExpression(node, ctx) {
      const parent = ctx.ancestors[ctx.ancestors.length - 1];
      // the callee of a call is that call's matcher chain, not an assertion of its own; a member
      // the chain goes on past is one only when it goes on with chai's words
      // (`expect(x).to.be.true.and.not.false`)
      if (parent?.type === 'CallExpression' && child(parent, 'callee') === node) return;
      if (parent?.type === 'MemberExpression' && child(parent, 'object') === node) {
        const next = str(child(parent, 'property') ?? parent, 'name') ?? '';
        if (!CHAI_WORDS.has(next) && next !== 'not') return;
      }
      const found = finder.findProperty(node);
      if (found) recordAssertion(node, found, ctx);
    },
    'CallExpression:exit'(node) {
      if (node === currentTestNode) {
        currentTest = undefined;
        currentTestNode = undefined;
        for (const [binding, original] of testRestore) {
          if (original.helper) binding.helper = original.helper;
          else delete binding.helper;
          if (original.methods) binding.methods = original.methods;
          else delete binding.methods;
          if (original.importFrom !== undefined) binding.importFrom = original.importFrom;
          else delete binding.importFrom;
          if (original.framework) binding.framework = original.framework;
          else delete binding.framework;
        }
        testRestore.clear();
        popTarget(node);
      }
      const top = frames[frames.length - 1];
      if (top && top.node === node) frames.pop();
    },

    Program(node) {
      for (const stmt of children(node, 'body')) {
        if (stmt.type === 'ImportDeclaration') registerImport(stmt);
      }
      hoistDeclarations(children(node, 'body'));
      collectTestCallbacks(node, []);
    },
    FunctionDeclaration(node) {
      const id = child(node, 'id');
      const name = id ? str(id, 'name') : undefined;
      // A named function is a helper: its assertions count only where it is called.
      if (name) {
        const binding = scope.names.get(name) ?? { mock: false };
        binding.mock = false;
        delete binding.pending;
        binding.helper = deferFunction(node);
        scope.names.set(name, binding);
      }
      enterFunction(node);
    },
    'FunctionDeclaration:exit'(node) {
      popScope();
      popTarget(node);
    },
    FunctionExpression: enterFunction,
    'FunctionExpression:exit'(node) {
      popScope();
      popTarget(node);
    },
    ArrowFunctionExpression: enterFunction,
    'ArrowFunctionExpression:exit'(node) {
      popScope();
      popTarget(node);
    },

    ClassDeclaration(node) {
      const id = child(node, 'id');
      const name = id ? str(id, 'name') : undefined;
      if (name) scope.names.set(name, { mock: false });
    },
    // namespace N { ... } is a function-like scope of its own
    TSModuleBlock(node) {
      pushScope(true);
      hoistDeclarations(children(node, 'body'));
    },
    'TSModuleBlock:exit': popScope,
    // [() => ..., () => ...] and class fields store functions that run only when called
    ArrayExpression(node) {
      for (const element of children(node, 'elements')) {
        const e = unwrap(element);
        if (isFunction(e)) deferredFns.add(e);
      }
    },
    PropertyDefinition(node) {
      const value = child(node, 'value');
      const fn = value ? unwrap(value) : undefined;
      if (fn && isFunction(fn)) deferredFns.add(fn);
    },

    BlockStatement(node) {
      pushScope();
      hoistDeclarations(children(node, 'body'));
    },
    'BlockStatement:exit': popScope,
    // the cases share one scope, so a `const` in one is not the outer name
    SwitchStatement(node) {
      pushScope();
      hoistDeclarations(children(node, 'cases').flatMap((c) => children(c, 'consequent')));
    },
    'SwitchStatement:exit': popScope,
    ForStatement: () => pushScope(),
    'ForStatement:exit': popScope,
    ForInStatement: () => pushScope(),
    'ForInStatement:exit': popScope,
    ForOfStatement: () => pushScope(),
    'ForOfStatement:exit': popScope,
    CatchClause(node) {
      pushScope();
      const names: string[] = [];
      patternNames(child(node, 'param'), names);
      for (const name of names) scope.names.set(name, { mock: false });
    },
    'CatchClause:exit': popScope,

    VariableDeclarator(node, ctx) {
      // `var` belongs to the nearest function (or the file), not to the block it is written in
      const declaration = ctx.ancestors[ctx.ancestors.length - 1];
      const owner =
        declaration && str(declaration, 'kind') === 'var' ? scope.functionScope() : scope;
      const id = child(node, 'id');
      const initRaw = child(node, 'init');
      const names: string[] = [];
      patternNames(id, names);
      const init = initRaw ? unwrap(initRaw) : undefined;

      if (init && isFunction(init) && id?.type === 'Identifier' && names[0]) {
        owner.names.set(names[0], { mock: false, helper: deferFunction(init) });
        targets[targets.length - 1]!.node = node; // popped on the declarator's exit
        return;
      }
      const from = bindingFrom(initRaw);
      const external = moduleOf(initRaw);
      for (const name of names) owner.names.set(name, { ...from });
      // what a const holds, for the rules that read it: a plain name with an initializer
      if (
        declaration &&
        str(declaration, 'kind') === 'const' &&
        id?.type === 'Identifier' &&
        init
      ) {
        owner.names.get(names[0]!)!.value = { node: init, scope: owner, pos: node.start };
      }
      if (external) {
        for (const name of names) owner.names.get(name)!.importFrom = external.spec;
        if (external.spec === 'chai') {
          if (id?.type === 'Identifier' && names[0]) {
            if (external.member === undefined)
              owner.names.get(names[0])!.framework = { kind: 'namespace' };
            else if (external.member === 'expect')
              owner.names.get(names[0])!.framework = { kind: 'named', imported: 'expect' };
          } else if (id?.type === 'ObjectPattern' && external.member === undefined) {
            for (const prop of children(id, 'properties')) {
              const key = child(prop, 'key');
              const value = child(prop, 'value');
              const local = value?.type === 'Identifier' ? str(value, 'name') : undefined;
              const binding = local ? owner.names.get(local) : undefined;
              if (binding && key && keyName(key) === 'expect')
                binding.framework = { kind: 'named', imported: 'expect' };
            }
          }
        }
      }

      // const { test } = require('node:test'): a framework binding, not a local shadow
      const fwModule = frameworkFromRequire(initRaw);
      if (fwModule) {
        frameworkImports.push(fwModule);
        if (id?.type === 'Identifier' && names[0]) {
          owner.names.get(names[0])!.framework = { kind: 'named', imported: 'test' };
        } else if (id?.type === 'ObjectPattern') {
          for (const prop of children(id, 'properties')) {
            const key = child(prop, 'key');
            const value = child(prop, 'value');
            const imported = key ? keyName(key) : undefined;
            const local = value?.type === 'Identifier' ? str(value, 'name') : undefined;
            const binding = local ? owner.names.get(local) : undefined;
            if (imported && binding) binding.framework = { kind: 'named', imported };
          }
        }
        for (const n of names) owner.names.get(n)!.importFrom = fwModuleName(initRaw)!;
      }

      // const assert = require('node:assert'), const { strictEqual } = require('node:assert')
      const required = assertFromRequire(initRaw);
      if (required && id?.type === 'Identifier' && names[0]) {
        owner.names.get(names[0])!.assert = { kind: 'namespace', strict: required.strict };
      } else if (required && id?.type === 'ObjectPattern') {
        for (const prop of children(id, 'properties')) {
          const key = child(prop, 'key');
          const value = child(prop, 'value');
          const imported = key ? str(key, 'name') : undefined;
          const local = value?.type === 'Identifier' ? str(value, 'name') : undefined;
          const binding = local ? owner.names.get(local) : undefined;
          if (!imported || !binding) continue;
          binding.assert =
            imported === 'strict'
              ? { kind: 'namespace', strict: true }
              : { kind: 'named', imported, strict: required.strict };
        }
      }
    },
    'VariableDeclarator:exit': popTarget,

    // const page = { expectOk() { ... }, check: () => ... }: functions stored in properties run
    // only when called, so they are isolated, and `page.expectOk()` can find them.
    Property(node, ctx) {
      const value = child(node, 'value');
      const fn = value ? unwrap(value) : undefined;
      if (!fn || !isFunction(fn)) return;
      if (targets.length > 0 && handedToCall(ctx.ancestors)) return;
      const def = deferFunction(fn);
      targets[targets.length - 1]!.node = node;
      const object = ctx.ancestors[ctx.ancestors.length - 1];
      const declarator = ctx.ancestors[ctx.ancestors.length - 2];
      const declaredId = declarator ? child(declarator, 'id') : undefined;
      const key = child(node, 'key');
      const keyName = key ? (str(key, 'name') ?? staticString(key)) : undefined;
      if (
        object?.type === 'ObjectExpression' &&
        declarator?.type === 'VariableDeclarator' &&
        declaredId?.type === 'Identifier' &&
        keyName
      ) {
        const binding = scope.names.get(str(declaredId, 'name') ?? '');
        if (binding) (binding.methods ??= new Map()).set(keyName, def);
      }
    },
    'Property:exit': popTarget,
    MethodDefinition(node) {
      const value = child(node, 'value');
      if (value && isFunction(value)) {
        deferFunction(value);
        targets[targets.length - 1]!.node = node;
      }
    },
    'MethodDefinition:exit': popTarget,

    UpdateExpression(node) {
      push({ pos: node.start, mutation: true });
    },

    // fn = vi.fn(), helper = () => ..., obj.check = () => ...
    AssignmentExpression(node) {
      push({ pos: node.start, mutation: true });
      if (node['operator'] !== '=') return;
      const leftRaw = child(node, 'left');
      const rightRaw = child(node, 'right');
      if (!leftRaw || !rightRaw) return;
      const left = unwrap(leftRaw);
      const right = unwrap(rightRaw);
      const name = left.type === 'Identifier' ? (str(left, 'name') ?? '') : undefined;
      const enclosing = innermostHelper(); // before the new function is registered
      if (isFunction(right)) {
        const def = deferFunction(right);
        targets[targets.length - 1]!.node = node;
        if (name !== undefined) reassign(name, { mock: false, helper: def }, enclosing);
        return;
      }
      if (name !== undefined) {
        reassign(name, { ...bindingFrom(rightRaw), ...chaiFrom(rightRaw) }, enclosing);
      }
    },
    'AssignmentExpression:exit': popTarget,
  };

  const finish = (source: string): TestSummary => {
    const isMock = (state: MockState): boolean =>
      state.mock || state.imports.some((spec) => mockedModules.has(spec));

    const matcherCalls = new Set<AstNode>();
    const toUse = (e: Extract<Entry, { ref: MatcherRef }>): MatcherUse => {
      matcherCalls.add(e.node);
      const resolved = lattice.resolveMatcher(e.ref);
      const use: MatcherUse = {
        name: e.ref.name,
        strength: resolved.strength,
        negated: resolved.negated,
        subjectIsMock: e.signals.viaMock || isMock(e.mock),
      };
      if (e.subject) use.subjectKey = hashNode(unwrap(e.subject)).slice(0, 16);
      use.argsKey = hashNode({
        type: 'Arguments',
        start: 0,
        end: 0,
        arguments: children(e.node, 'arguments'),
      } as AstNode).slice(0, 16);
      if (resolved.known && resolved.chain !== undefined && resolved.rank !== undefined) {
        use.chain = resolved.chain;
        use.rank = resolved.rank;
      }
      return use;
    };

    const helperOf = (e: Extract<Entry, { call: string }>): HelperDef | undefined => {
      if (e.def !== undefined) return e.def ?? undefined; // what the name stood for at the call
      // a function declared later: its final definition, through any alias of it
      let binding = e.scope.lookup(e.call);
      for (let guard = 0; binding && guard < 10; guard++, binding = binding.alias) {
        const def = e.method === undefined ? binding.helper : binding.methods?.get(e.method);
        if (def) return def;
      }
      return undefined;
    };

    /**
     * Matchers and timeout effects of some code, with helper calls followed `levels` deep: a helper
     * that calls another helper (`readRows(page)` wrapping `readPicker(page, placeholder)`) is
     * read through. `inside` holds the helpers already being read, so recursion stops.
     */
    const expand = (
      entries: readonly Entry[],
      out: ExpandOut,
      levels: number,
      inside: ReadonlySet<HelperDef> = new Set(),
    ): void => {
      // an assertion before the calls inside it (`expect(x)` starts where the assertion does)
      const order = (e: Entry): number => ('ref' in e ? 0 : 1);
      for (const entry of [...entries].sort((a, b) => a.pos - b.pos || order(a) - order(b))) {
        if ('mutation' in entry) {
          out.step++;
          continue;
        }
        // a guard in a named test body is the check of that test only: another test that calls the
        // body as a helper may swallow what it throws, so the guard is not credited there
        if ('throws' in entry) {
          if (inside.size === 0) out.throws = true;
          continue;
        }
        const called = 'call' in entry && entry.guarded ? helperOf(entry) : undefined;
        if (called?.alwaysThrows && !testCallbackFns.has(called.node)) out.throws = true;
        if (!('ref' in entry) && !('timeout' in entry) && entry.pos >= out.within) out.step++;
        if ('ref' in entry) {
          const pending = entry.pendingCall;
          if (
            pending &&
            helperOf({
              pos: 0,
              call: pending.name,
              ...(pending.method === undefined ? {} : { method: pending.method }),
              scope: pending.scope,
            })
          ) {
            continue;
          }
          const use: MatcherUse = toUse(entry);
          if (inside.size > 0) use.viaHelper = true;
          if (out.step > 0) use.step = out.step;
          out.within = entry.node.end;
          const resolved = lattice.resolveMatcher(entry.ref);
          out.uses.push(use);
          out.facts.push({
            node: entry.node,
            loc: entry.loc,
            matcher: use.name,
            canonical: resolved.canonical,
            strength: use.strength,
            negated: use.negated,
            subject: entry.subject,
            ...(entry.operands ? { operands: entry.operands } : {}),
            subjectText: entry.subject ? sourceText(source, unwrap(entry.subject)) : undefined,
            subjectIsMock: use.subjectIsMock,
            viaHelper: inside.size > 0,
            known: resolved.known,
            custom: entry.custom,
            typeLevel: entry.typeLevel,
            valuesOf: valuesAt(entry.scope, entry.pos),
            resolves: entry.ref.modifiers?.includes('resolves') === true,
            settlesLater:
              ASYNC_ASSERTIONS.has(use.name) ||
              use.name.startsWith('wait.') ||
              (use.name.startsWith('chai.') && entry.ref.modifiers?.includes('resolves') === true),
          });
        } else if ('timeout' in entry) out.timeout = entry.timeout;
        else if (levels > 0) {
          const def = helperOf(entry);
          if (def && !inside.has(def)) {
            // positions in the helper are not comparable with those here
            const within = out.within;
            out.within = -1;
            expand(def.entries, out, levels - 1, new Set([...inside, def]));
            out.within = within;
          }
        }
      }
    };

    // Tests that a function registers exist once per call, under the suite that calls it.
    const registered: RawTest[] = [];
    /**
     * Declarations in a helper that take their title from the same parameter, in the same suite,
     * are alternatives when each but the last is returned
     * (`if (ok) return test(name, fn); return test.skip(name, fn)`): one call registers one test,
     * and the one that runs the body it was given, unmodified, stands for them. Declarations that
     * all run (`test(name, fn); test.only(name, fn)`) each register a test.
     */
    const registeredBy = (templates: readonly RawTest[]): RawTest[] => {
      const byTitle = new Map<string, RawTest[]>();
      const out: RawTest[] = [];
      for (const t of templates) {
        // a registration in `finally` runs whatever happened before it: never an alternative
        if (t.nameParam === undefined || t.inFinally) out.push(t);
        else {
          const key = `${t.nameParam}\u0000${t.path.join('\u0000')}`;
          byTitle.set(key, [...(byTitle.get(key) ?? []), t]);
        }
      }
      for (const raw of byTitle.values()) {
        // the branches of one conditional register one test between them
        const branches = new Map<number, RawTest[]>();
        const group: RawTest[] = [];
        const sorted = [...raw].sort((a, b) => a.order - b.order);
        // an unguarded `return test(...)` ends the helper: what is written after it never runs
        const exit = sorted.findIndex((t) => t.exits === true);
        for (const t of exit < 0 ? sorted : sorted.slice(0, exit + 1)) {
          if (t.alternativeOf === undefined) group.push(t);
          else if (branches.has(t.alternativeOf)) branches.get(t.alternativeOf)!.push(t);
          else {
            const list = [t];
            branches.set(t.alternativeOf, list);
            group.push(t);
          }
        }
        for (const [i, t] of group.entries()) {
          const list = t.alternativeOf !== undefined ? branches.get(t.alternativeOf) : undefined;
          if (list && list.length > 1) {
            group[i] = {
              ...(list.find((b) => b.fnParam !== undefined && b.modifier === undefined) ??
                list.find((b) => b.fnParam !== undefined) ??
                t),
              ...(t.returned ? { returned: true } : {}),
            };
          }
        }
        if (!group.slice(0, -1).every((t) => t.returned === true)) {
          out.push(...group);
          continue;
        }
        out.push(
          group.find((t) => t.fnParam !== undefined && t.modifier === undefined) ??
            group.find((t) => t.fnParam !== undefined) ??
            group[0]!,
        );
      }
      return out.sort((a, b) => a.order - b.order);
    };
    /** The title and body a call hands to a helper's declaration. */
    const fromArguments = (template: RawTest, call: Invocation): Partial<RawTest> => {
      const out: Partial<RawTest> = {};
      const titleArg =
        template.nameParam !== undefined ? call.args?.[template.nameParam] : undefined;
      // the call's title, as a direct test would have it: its text when it is not a literal
      if (titleArg) {
        out.name = nameOf(source, titleArg);
        if (call.loc) out.loc = call.loc;
      }
      const bodyArg = template.fnParam !== undefined ? call.args?.[template.fnParam] : undefined;
      const fn = bodyArg ? unwrap(bodyArg) : undefined;
      if (fn && isFunction(fn)) {
        const body = child(fn, 'body');
        out.fn = fn;
        out.body = body;
        out.bodyHash = hashNode(body);
        const def = argDefs.get(fn);
        out.fnRef = { node: fn, scope: call.scope, def: def ?? null };
        if (def?.modifier) {
          out.modifier = pickModifier(
            [template.modifier, def.modifier].filter((m): m is TestModifier => m !== undefined),
          );
        }
      } else if (fn?.type === 'Identifier') {
        const def = template.fnParam !== undefined ? call.argDefs?.[template.fnParam] : undefined;
        out.fnRef = { node: fn, scope: call.scope, ...(def !== undefined ? { def } : {}) };
        out.bodyHash = undefined;
        // a named body that skips itself skips the test; a body declared below is found by name
        // `null` was captured: not a local helper at the call, whatever the name holds later
        const resolved =
          def !== undefined ? (def ?? undefined) : call.scope.lookup(str(fn, 'name') ?? '')?.helper;
        const mod = resolved?.modifier;
        if (mod) {
          out.modifier = pickModifier(
            [template.modifier, mod].filter((m): m is TestModifier => m !== undefined),
          );
        }
      }
      return out;
    };
    for (const call of [...invocations].sort((a, b) => a.pos - b.pos)) {
      const def =
        call.def !== undefined ? (call.def ?? undefined) : call.scope.lookup(call.name)?.helper;
      // a function that sets a timeout while tests are being registered configures the file or
      // the suite that called it, at the call
      for (const entry of def?.entries ?? []) {
        if ('timeout' in entry) {
          timeoutEvents.push({
            pos: call.pos + entry.pos / 1e9,
            frame: call.frames[call.frames.length - 1],
            ms: entry.timeout,
          });
        }
      }
      for (const template of registeredBy(def?.templates ?? [])) {
        registered.push({
          ...template,
          ...fromArguments(template, call),
          path: [...call.frames.map((f) => f.name), ...template.path],
          ancestors: [...call.frames, ...template.ancestors],
          order: call.pos + template.order / 1e9,
        });
      }
    }
    // Suite and file timeouts apply in source order, whichever way they were set.
    for (const event of timeoutEvents.sort((a, b) => a.pos - b.pos)) {
      if (event.frame) event.frame.timeout = event.ms;
      else fileTimeout = event.ms;
    }
    const all = [...tests, ...registered].sort((a, b) => a.order - b.order);

    const used = new Set<string>();
    const counters = new Map<string, number>();
    const cases: TestCase[] = all.map((t) => {
      const out: ExpandOut = { uses: [], facts: [], step: 0, within: -1 };
      // `test('x', namedFn)`: the named function is the test body, so it is expanded exactly like
      // an inline body, with helper calls followed up to HELPER_LEVELS deep.
      const callback = t.fnRef
        ? t.fnRef.def !== undefined
          ? (t.fnRef.def ?? undefined)
          : t.fnRef.scope.lookup(str(t.fnRef.node, 'name') ?? '')?.helper
        : undefined;
      if (callback) expand(callback.entries, out, HELPER_LEVELS);
      expand(t.entries, out, HELPER_LEVELS);

      // Ids are unique even when a title already looks like a suffixed one ('x', 'x', 'x #2').
      const base = [...t.path, t.name].join(' > ');
      let n = counters.get(base) ?? 0;
      let id: string;
      do {
        n++;
        id = n === 1 ? base : `${base} #${n}`;
      } while (used.has(id));
      counters.set(base, n);
      used.add(id);

      const bodyHash =
        t.bodyHash ?? hashNode(callback ? child(callback.node, 'body') : t.fnRef?.node);

      const tc: TestCase = { id, title: t.name, loc: t.loc, matchers: out.uses, bodyHash };
      if (t.body) {
        tc.calls = calledNames(t.body);
        tc.words = bodyWords(t.body);
        tc.steps = bodySteps(t.body, matcherCalls);
      }
      const inheritedFrom = [...t.ancestors].reverse().find((f) => f.modifier);
      const modifier = t.modifier ?? inheritedFrom?.modifier;
      if (modifier) tc.modifier = modifier;
      const modifiers: NonNullable<TestCase['modifiers']> = [];
      t.ancestors.forEach((frame, i) => {
        if (!frame.modifier) return;
        // the suite's own name path, so the same `describe.only` can be recognised across versions
        const suite = t.path.slice(0, i + 1).join(' > ');
        modifiers.push({ modifier: frame.modifier, loc: frame.loc, suite });
      });
      if (t.modifier) modifiers.push({ modifier: t.modifier, loc: t.loc });
      if (modifiers.length > 0) tc.modifiers = modifiers;
      const timeout =
        out.timeout ??
        t.timeout ??
        [...t.ancestors].reverse().find((f) => f.timeout !== undefined)?.timeout ??
        fileTimeout;
      if (timeout !== undefined) tc.timeoutMs = timeout;
      // A test turned off anywhere on its path never runs, whatever its own modifier says
      // (`describe.skip` around `test.fails`). The stored summary keeps the winner as before.
      const off = [t.modifier, ...[...t.ancestors].reverse().map((f) => f.modifier)].find(
        (m) => m === 'skip' || m === 'todo' || m === 'fixme',
      );
      const factModifier = off ?? modifier;
      // `test('x', namedFn)`: the callback is the named function
      const fn = t.fn ?? callback?.node;
      const body = t.body ?? (callback ? child(callback.node, 'body') : undefined);
      factList.push({
        id,
        loc: t.loc,
        ...(factModifier ? { modifier: factModifier } : {}),
        ...(body ? { body } : {}),
        ...(fn ? { fn } : {}),
        assertions: out.facts,
        ...(out.throws ? { throws: true } : {}),
        // read off the specifiers as written: resolving imports later drops packages
        ...(imports.some((spec) => spec.startsWith('@testing-library/'))
          ? { testingLibrary: true }
          : {}),
      });
      return tc;
    });

    const framework: TestSummary['framework'] =
      frameworkImports[0] ?? (sawVi ? 'vitest' : sawJest ? 'jest' : 'unknown');
    return { hash: hashText(source), framework, imports, tests: cases };
  };

  return { visitor, finish, facts: () => factList, mocks: () => moduleMocks };
}
