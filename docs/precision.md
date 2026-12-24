# Precision

A rule that cries wolf gets turned off, so every rule is measured before it is trusted. This page says how, and what the numbers decide.

## What is measured

The corpus (`corpus/`) holds real test files that AI coding agents wrote or changed, from public repositories with permissive licences (`corpus/NOTICE.md` lists them). Each test in each file is labelled, per rule: does it have the problem?

- **Precision**: of the findings crashdummy reports, how many are real problems. Reported with a 95% Wilson interval, because a few findings say little.
- **Recall**: of the real problems on the random set, how many crashdummy reports. The random set is drawn without looking at findings, so it is the only fair measure of misses.
- **Agreement**: Cohen's and Fleiss' kappa between the three model labellers, so a rule nobody can agree on is visible.

## Who decides what is a real problem

In this order, for each test and rule (`corpus/LABELING.md` has the definitions):

1. A human `yes` or `no` is final.
2. A human `unsure` goes to the majority of the three model labellers (Opus, Sonnet, Haiku, each labelled blind).
3. With no human label, the models decide only when all three agree.

Anything else is left out of the counts. `results.json` says whether a human labelled anything (`humanLabels`) and how many of each rule's counts came from a human.

## Which rules ship on

A rule ships **on** by default only with at least 20 labelled findings and at least 90% precision. Otherwise it ships **off** (`corpus/defaults.json` says why for each rule). Turn one on in the config:

```json
{ "rules": { "oracle/weak-matcher": "on" } }
```

`crashdummy explain <rule>` says when a rule ships off. Unknown stays unknown: a rule with too few findings is "not measured yet", not "wrong".

## Checks that need no labels

`corpus/tools/mutants.mjs` breaks real test files in known ways (drops an assertion, weakens a matcher, adds `.skip`, removes a test, and so on) and makes harmless edits (renames a test, adds a test). A rule must catch the first and stay quiet on the second. CI runs it, and each operator needs 90% recall or at most 2% noise. It checks detection, not how often a rule is right on real code, so it supports precision numbers and does not replace them.

## Updating

```bash
pnpm build
pnpm corpus:update   # writes corpus/results.json and corpus/defaults.json
pnpm corpus:check    # CI: fails if either is out of date
```

`corpus:update` does not change what the engine does. Copying the measured on/off into the engine (`packages/core/src/rules/defaults.json`) is a maintainer's decision: `node corpus/tools/measure.mjs --apply`.

## Limits

The corpus is a few dozen files, so a rule that fires rarely cannot reach 20 labelled findings however good it is. Those rules say "not measured yet". Growing the corpus (`corpus/tools/harvest.mjs`, `select.mjs`) is how they get measured. The pool items (`corpus/pool-items.json`) come in batches: after the pool grows, `node corpus/tools/pool-items.mjs --add <n> --out <dir>` draws batch `n` from files no earlier batch used, and leaves the labelled items as they are. Some rules barely fire on real AI-written changes (`integrity/modifier-added` never has, in 2,428 files), so random batches will not measure them.
