# crashdummy

## 0.1.0

### Minor Changes

- 0c14db4: A function named `expectX` or `assertX` that is imported from another file now counts as an assertion without configuration, because its body cannot be read. Any other helper name still goes in `assertFunctionNames`. A helper written in the same file is still followed, so one called `expectOk` that asserts nothing does not count. Cached summaries are rebuilt.
- 51ea52a: `crashdummy` now checks your tests. It scores each changed test file out of 100, fails changes that weaken a suite, and prints the result as `pretty`, `agent` or `json`. Exit codes are stable: 0 pass, 1 fail, 2 warn (with `--strict-warn`), 3 tool error. `crashdummy explain <rule>` shows what a rule catches and how to fix it. Config goes in `.crashdummy/config.json`.

### Patch Changes

- f89b8b0: Integrity findings now say which test they are about. `integrity/test-removed`, `assertions-dropped` and `matcher-weakened` set `test` on each finding, and `modifier-added` sets `test`, or `tests` when it groups several tests that were turned off together. The `json` format carries the new fields.
- 825585a: `oracle/interaction-only` no longer reports tests that pin the arguments of a call (`toHaveBeenCalledWith`, `toHaveBeenCalledExactlyOnceWith` and the like). What the code hands to a logger, a sender or an exit function is its output. The rule now covers only "was it called" and "how many times".
- 172bacd: Fewer false alarms from the oracle rules. `oracle/no-assertion` now counts `expect` taken from the test context (`({ expect }) => ...`) and `expectTypeOf(...)`. `oracle/weak-matcher` reports a test only when none of its assertions checks a value, and ignores truthiness checks on yes/no values and `toHaveBeenCalledWith(expect.anything(), ...)` with other arguments pinned. `oracle/interaction-only` ignores `not.toHaveBeenCalled()`.
- 8f60288: `oracle/no-assertion` follow-ups. A callback registered both as `test(...)` and `test.each(...)` keeps the context position of every form. The test context's `expect` is recognised when it is renamed (`({ expect: check }) => ...`) or reached through the context object (`ctx.expect(...)`). A function parameter that shadows `test` no longer makes the callback it registers a test body.
- 147279f: `integrity/matcher-weakened` no longer reports `toContain` becoming `toMatch`. Both check that a string contains something, so `toMatch` now has the same strength as `toContain`.

## 0.0.2

### Patch Changes

- d93cf58: Scaffold the monorepo: workspace, bundler, test and release tooling.
