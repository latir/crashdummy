# Oracle rules

Oracle rules ask one question of a single test file: does each test check what the code does? They run on the same parse as the summary builder, so adding them costs no extra pass. Each finding has a one-line message, a fix hint and an evidence rating. The score takes `penalty` per finding, up to `cap` per rule per file. A **gate** also fails the check, because a test like that checks nothing at all.

| Rule                            | Fires when                                                                                                                           | Evidence | Penalty / cap | Gate    |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | -------- | ------------- | ------- |
| `oracle/no-assertion`           | A test has no assertion, after following local helpers up to three levels deep.                                                      | strong   | 15 / 30       | yes     |
| `oracle/tautological-assertion` | The checked value is a literal, or a plain reference is compared with itself (`expect(x).toBe(x)`).                                  | strong   | 15 / 30       | yes     |
| `oracle/swallowed-async`        | An `.resolves` / `.rejects` assertion is not awaited or returned, `expect` runs in a dropped `.then`, or an async test takes `done`. | strong   | 10 / 20       | yes     |
| `oracle/mocks-subject`          | `vi.mock` / `jest.mock` replaces the module the test file is named after (`cart.test.ts` and `./cart`).                              | moderate | 15 / 30       | not yet |
| `oracle/tautological-mock`      | A mock is set to return X and the test asserts that its own result is X.                                                             | moderate | 12 / 24       | no      |
| `oracle/weak-matcher`           | A value is only checked for existing (`toBeTruthy`, `toBeDefined`, `not.toBeNull`), with no stronger assertion on it.                | moderate | 5 / 15        | no      |
| `oracle/interaction-only`       | Every assertion is `toHaveBeenCalled*`, and the test captured a result it never checks.                                              | moderate | 6 / 18        | no      |

## Warnings until measured

`oracle/weak-matcher` and `oracle/mocks-subject` stay at warning severity until precision is measured on the corpus. `mocks-subject` becomes a gate for full mocks only. A partial mock, where the factory spreads the real module (`importOriginal`, `requireActual`), only warns and takes no penalty.

## Custom assertion helpers

A helper imported from another file cannot be followed, so crashdummy goes by its name. A function called `expectX` or `assertX` (an upper-case letter or `_` after the prefix, so `expectNoViolations` and `assertValid_`, not `expected` or `assertion`) counts as an assertion without any configuration, and so does a method such as `helpers.expectOk()`. What it checks is up to the helper, so it counts as an assertion but never as a strong one.

Any other name has to be listed in `assertFunctionNames` (`*` is a wildcard, matched against the dotted call path):

```json
{ "assertFunctionNames": ["verifyReady", "check*", "helpers.verify*"] }
```

Helpers in the same file are followed up to three levels deep (a helper, the helpers it calls, and theirs) without any configuration, whatever they are called. That includes one named `expectOk`: if its body asserts nothing, calling it is not an assertion. The name is only trusted when the code cannot be read.

## What counts as an assertion

Besides `expect(...)`, `assert.*` and `t.assert.*`:

- `expect` taken from the test context, as in vitest's `it('x', ({ expect }) => { ... })`.
- `expect` from CommonJS: `const { expect } = require('chai')`, `const { expect: check } = require('chai')`, `const expect = require('chai').expect`, and `const chai = require('chai')` with `chai.expect`. A local function named `expect` is still a local, and is not an assertion.
- A handler handed to a call inside an options object, as in `await new Promise((r) => { stream({ handler: (job) => { expect(job.id).toBe(1); r(); } }) })`, runs in the test the way a callback passed straight to the call does. A handler stored in a variable first, or returned by a mock setup (`vi.fn().mockReturnValue({ run() { ... } })`), does not.
- A test that fails itself with a guarded `throw`: `if (r.total !== 3) throw new Error('bad')`, or a call to a local helper whose body only throws, `fail('bad')`. The `if` must be in the test's own body, not a callback, not a `catch`, and its condition must not read `process` or `import.meta`, so `if (!process.env.KEY) throw ...` is a setup guard and is still reported. The test is then not reported by `oracle/no-assertion`, but it adds no matcher, so it does not change the strength of the test.
- Chai: `expect(x).to.equal(1)`, `expect(x).to.deep.equal([1])`, `x.should.have.lengthOf(2)`, and the assertions that are a property, not a call: `expect(x).to.be.true`, `.to.be.null`, `.to.exist`, sinon-chai's `.to.have.been.calledOnce`, chai-as-promised's `.to.be.rejected` and `.to.eventually.equal(3)`. Chai's matchers are scored like their Jest counterparts (`to.equal(1)` is `toBe(1)`, `to.deep.equal` is `toEqual`, `to.exist` is `toBeDefined`), so moving from one to the other is not a weakening, and the oracle rules treat them alike (`to.be.ok` on a yes-or-no value is fine, as `toBeTruthy()` is). Chai's `expect` counts under another name (`expect as check`) or through the namespace (`chai.expect(...)`), and a property assertion that a chain goes on past (`to.be.true.and.not.false`) still counts.
- Browser waits that name their target and fail the test when it never comes: `page.waitForURL(pattern)`, `page.waitForSelector(sel)`, `locator.waitFor()`, `page.waitForResponse(url)`, `waitForRequest`, `waitForEvent`, `waitForFunction`. A fixed sleep (`waitForTimeout`) and `waitForLoadState` check nothing and do not count, and a method written in the file is followed rather than trusted by its name. `oracle/swallowed-async` reports these waits, and chai-as-promised or hardhat assertions (`.to.eventually...`, `.to.be.rejected`, `.to.be.revertedWith(...)`), when nothing awaits or returns them. They count as assertions without being scored for strength, so a test that only waits is not reported by `oracle/weak-matcher` either.
- The AWS CDK's template assertions (`template.hasResourceProperties(...)`, `resourceCountIs`, `hasResource`, `hasOutput`, ...) in a file that imports `aws-cdk-lib/assertions`. They count as assertions without being scored for strength.
- `expectTypeOf(...)` type assertions (`toEqualTypeOf`, `toMatchTypeOf` and the rest).
- `expect.element(...)` (vitest browser mode), `sinon.assert.*`, supertest's `.expect(status)` on a request chain, and the assertions a runner puts on the test's own argument (`t.is`, `t.deepEqual`, `t.true` in ava and tap). They count as assertions without being scored for strength.

A test whose title says that nothing going wrong is the point (`does not throw`, `renders without throwing`, `handles it gracefully`, `is safe`, `is a no-op`) is a smoke test on purpose and is not reported by `oracle/no-assertion`. So is a test with a comment in its body that says the same (`// Should not throw`, `// won't crash`, `// does not reject`). A comment outside the test, or one that says the opposite (`// should throw when null`), does not count.

The context is the first parameter of a `test(...)` callback and the second of a `test.for(table)(...)` callback. The parameters of a `test.each(table)(...)` callback are the table's data, not the context. If one named callback is registered in several forms, a parameter that is the context in any of them counts.

A local wrapper that takes a test's title and body and declares the test itself (`function slowTest(name, fn) { return test(name, fn) }`) declares one test per call: `slowTest('adds', () => { ... })` is a test called `adds` whose body is the function passed in. The wrapper can be declared anywhere in the file, and a body passed by name is the function that name holds at the call; its context parameter works as it does for `test(...)`. An unconditional `test.skip()` or `test.fixme()` at the top of the body skips that test. When the wrapper picks between several declarations with the same title and each but the last is returned (`if (ci) return test.skip(name, fn); return test(name, fn)`), only one runs, so a call is one test: the plain one that runs the body it was given. Declarations that all run (`test(name, fn); test.only(name, fn)`) are each a test.

## What `oracle/weak-matcher` leaves alone

It reports a test only when none of its assertions checks what a value is. Looking up one specific thing on a page (`screen.getByText('x')`, `wrapper.find('select')`, `el.querySelector('[data-x]')`, an attribute read) and asking whether it was found is the check, so that is not reported either. Only the lookup's own result counts: `expect(screen.getByTestId('total').textContent).toBeTruthy()` asks whether there is some text, not which, and is reported, as is anything made from the result (`.textContent.trim()`, `Number(...)`). One real check anywhere in the test, such as `toBe(3)`, makes the existence checks guards, so it stays quiet. It also stays quiet for a truthiness check on a value that is already a yes or no (`assert.ok(list.includes(x))`, `assert(result.success)`), and for `toHaveBeenCalledWith(expect.anything(), 'a', 'b')`, where the other arguments are pinned. Asking whether a call gave something back rather than nothing is a check too, the way a lookup is: `expect(find('keyboard')).toBeDefined()`, `expect(refusal('pa', verb)).not.toBeNull()`, `await expect(schedule(editor)).resolves.toBeDefined()`. A value kept in a variable and only checked for existing is not (`const service = new Service(...); expect(service).toBeDefined()`), and neither is anything that always gives something back: `new Service(...)`, a conversion such as `Number(...)`, a string or array method such as `.trim()` or `.map(...)`, or `Promise.resolve(x)` (also written `Promise['resolve'](x)`; a variable key such as `Promise[name](x)` is not read as its own name). A test whose title says existence is the point (`is defined on construction`, `includes all expected keys`, `carries a brand icon`, `exposes the entries`, but not a condition such as `computes the total when a discount exists`, or a claim about a value such as `has a custom temperature`) or that it is a smoke test (`renders without error`) is not reported either. Names that read as a yes or no count as one: `assert.ok(ok)`, sinon's `stub.calledOnceWith(...)`, `skillVisibleIn(...)`.

## What `oracle/interaction-only` leaves alone

It reports a test only when it stores the result of a call and never reads it again: the code under test was called, its result was ignored, and the only checks are calls. A result that is used (`const cleanup = build(); await cleanup(); expect(stop).toHaveBeenCalledTimes(1)`) means the code is being driven, and the call count is the behaviour. Only "was it called" and "how many times" count as an interaction check: `toHaveBeenCalled()`, `toHaveBeenCalledTimes(n)`, `toHaveBeenCalledOnce()` and their aliases. A test that asserts `not.toHaveBeenCalled()` is checking that nothing was sent. That is the behaviour, so it is not reported. A test that pins the arguments (`toHaveBeenCalledWith(...)`, `toHaveBeenCalledExactlyOnceWith(...)`) is checking what the code handed to a logger, a sender or an exit function, which is its output. It is not reported either.

## What it does not do

- Tests marked `skip`, `todo` or `fixme` are not judged. Turning a test off is the integrity layer's concern.
- When the module under test cannot be told (no import matches the test file's name), `mocks-subject` stays quiet. Unknown stays unknown.
- Adding assertions is never rewarded. No rule counts assertions.
