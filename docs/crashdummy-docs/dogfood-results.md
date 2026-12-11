# Dogfood results: crashdummy docs v0 (CD-34)

crashdummy docs v0 was run on this repo and on six open-source repos that keep agent files: AGENTS.md, CLAUDE.md, Claude rules and skills, Cursor rules and Copilot instructions. Every finding got a manual verdict. Every one of the 76 findings was a true positive, so no check had to be narrowed. The tool takes about 100 ms on a normal repo. It is still too slow on large monorepos.

Spec: [§11](spec.md#11-verification) rows 2, 5 and 6, [§10](spec.md#10-non-functional), [§14](spec.md#14-concerns) concern 1. Labels: [`packages/docs/test/dogfood/verdicts.json`](../../packages/docs/test/dogfood/verdicts.json).

## Repos

All runs used the built bin at this branch (CD-33 merged in). The checkouts were shallow clones at the commits below. Only finding locations and verdicts are committed, never repo content.

| Repo                                                                                          | Commit         | Agent files (always / conditional / on demand) | Always-loaded tokens | Score | Findings |
| --------------------------------------------------------------------------------------------- | -------------- | ---------------------------------------------- | -------------------- | ----- | -------- |
| [latir/crashdummy](https://github.com/latir/crashdummy)                                       | `9598578855ac` | 1 (1 / 0 / 0)                                  | ~974                 | 100   | 0        |
| [vercel/ai](https://github.com/vercel/ai)                                                     | `79c87ff7263c` | 5 (1 / 3 / 1)                                  | ~4,179               | 100   | 0        |
| [getsentry/sentry-javascript](https://github.com/getsentry/sentry-javascript)                 | `959720d03111` | 3 (1 / 2 / 0)                                  | ~1,418               | 100   | 0        |
| [modelcontextprotocol/typescript-sdk](https://github.com/modelcontextprotocol/typescript-sdk) | `afbf9de83032` | 2 (1 / 1 / 0)                                  | ~320                 | 100   | 0        |
| [triggerdotdev/trigger.dev](https://github.com/triggerdotdev/trigger.dev)                     | `44705fe82631` | 38 (5 / 20 / 13)                               | ~4,626               | 100   | 1        |
| [twentyhq/twenty](https://github.com/twentyhq/twenty)                                         | `172ab48db6e1` | 21 (2 / 17 / 2)                                | ~3,673               | 100   | 44       |
| [mastra-ai/mastra](https://github.com/mastra-ai/mastra)                                       | `8e5d9b89d55b` | 171 (2 / 42 / 127)                             | ~1,998               | 100   | 31       |

Full commit SHAs are in `verdicts.json`.

## Findings and verdicts

| Rule                   | Findings | True positives | False positives |
| ---------------------- | -------- | -------------- | --------------- |
| `stale/missing-path`   | 4        | 4              | 0               |
| `stale/missing-script` | 0        | n/a            | n/a             |
| `stale/missing-symbol` | 0        | n/a            | n/a             |
| `duplicate/section`    | 72       | 72             | 0               |
| **All**                | **76**   | **76**         | **0**           |

Precision is 100% on the labelled set (spec §11 bar). No check was changed or dropped for precision.

- **Stale paths (4, all true).** trigger.dev's `internal-packages/run-engine/AGENTS.md` names `src/locking.ts`, which has moved to `src/engine/locking.ts`. In mastra, a skill reference and a skill name files that are gone (`apply-builder-defaults.ts`, a `runtime.ts`), and `docs/CONTRIBUTING.md` lists a `guides/` folder that does not exist next to `docs/`, `models/` and `reference/`.
- **Duplicates (72, all true).** In twenty, seven app folders each have byte-identical AGENTS.md and CLAUDE.md files, and a scaffold template repeats them except for one clause. In mastra, a skill reference is a byte-identical copy of `docs/styleguides/DIAGRAM.md`, a skill repeats its reference's priority table, and SDK packages and templates repeat paragraphs. All the copies are in conditional or on-demand files, so none is dead text and every score stays 100 (spec §7).
- **No findings from `stale/missing-script` or `stale/missing-symbol`.** Their 100% precision on real repos is vacuous for now. One cause: the clones have no `node_modules`, so `pnpm x` and `yarn x` are never flagged (spec §6, binaries), and only `npm run` and `pnpm run` forms are checked.

## Gaps found (not false positives)

These are places where the tool counts too little, not too much. None of them is a false positive, so none is fixed here. Each needs a decision.

1. **Symlinked skill folders are not followed.** vercel/ai links `.claude/skills` to `skills/`, and sentry-javascript links it to `.agents/skills/`. The spec never follows a symlinked directory (§3), so those skills are not seen. Their descriptions are loaded on every session. With the folders followed, always-loaded tokens would rise from ~4,179 to ~4,979 in ai (+19%) and from ~1,418 to ~2,203 in sentry (+55%). This breaks the "never understate" rule. A fix would follow symlinked directories whose real path stays inside the root. Relative links would then have to resolve from the real path: a trial run on copied folders produced spurious `missing-path` findings for `../../` links. That trial also surfaced one likely true `stale/missing-symbol` finding in sentry (`clearGlobalScope()`, named next to a test utility file that lacks it). It is not in the labelled set.
2. **Cursor `mdc:` links are not followed.** trigger.dev's always-applied Cursor rules are one-line pointers such as `[repo.md](mdc:ai/references/repo.md)`. The `mdc:` scheme reads as a URL, so the linked files are neither counted nor checked.

## Speed

Time is the median of 11 runs of the built bin with `--format json`, Node startup included (`node bench/docs.mjs`). The machine had 4 cores and other jobs running. "Before" is one run of the CD-33 build.

| Target                         | Files in repo | JS/TS files | Before   | After      |
| ------------------------------ | ------------- | ----------- | -------- | ---------- |
| 10 agent files (bench, budget) | 13            | 2           | n/a      | **118 ms** |
| crashdummy (bench, budget)     | n/a           | n/a         | n/a      | **102 ms** |
| typescript-sdk                 | 1,267         | 802         | 192 ms   | 161 ms     |
| sentry-javascript              | 12,375        | 9,946       | 576 ms   | 423 ms     |
| ai                             | 10,569        | 8,549       | 701 ms   | 435 ms     |
| trigger.dev                    | 9,581         | 7,223       | 1,276 ms | 750 ms     |
| twenty                         | 49,985        | 43,706      | 1,485 ms | 1,536 ms   |
| mastra                         | 28,360        | 23,301      | 3,385 ms | 2,585 ms   |

- **The budget is met where the bench measures it**: 10 agent files and this repo both run in about 100 ms. CI runs the bench, and it fails at 300 ms.
- **What changed.** On ai, `stale/missing-symbol` took ~480 of ~700 ms. It searched the whole JS/TS tree for every backticked name, but a name can only be reported when it is a near miss of an export or sits next to a named file. Now the export shortlist runs first. The search covers only names that could be reported, and it drops each name once found. The export scan jumps from one `export` to the next instead of trying a multiline regex at every position. Output is unchanged on every fixture and all seven repos, and a differential test pins the export scanner to the old regex.
- **Large monorepos (8,500+ JS/TS files) are outside the budget.** The 300 ms budget (spec §10) is scoped to the bench cases: 10 agent files and this repo. On large monorepos, walking the tree, running `git ls-files` and reading every JS/TS file once (for the export shortlist) dominate; on twenty, reading 43,706 files alone takes about 0.5 s. This is a known limit, tracked in [CD-35](https://linear.app/latir/issue/CD-35/large-repos-track-benchmarks-and-investigate-the-speed-gap) with these timings as its baseline. Options there include reading sources in parallel or from a `git grep` prefilter, or making the symbol search opt-in past a size (`stale/missing-symbol` reported nothing on these repos).

## Outcome check (§11 row 6)

The check could not be shown on crashdummy. The report has nothing to act on: one always-loaded file (CLAUDE.md, ~974 tokens), 0 findings and a score of 100. Running the tool at every commit that changed CLAUDE.md (`811ee11`, `2c9ef29`, `99d1886`, `8c38791`, `0b51da2`) also gives 0 findings and 100 each time. None of the six other repos has dead always-loaded text either, because their findings sit in conditional or on-demand files. So the loop "act on the report, see the score rise" has no input yet. The only remaining lever is to trim CLAUDE.md, which is an owner decision, not a report finding. This row stays open until a repo with dead always-loaded text turns up.

## Registry

The Cursor and Windsurf entries **stay provisional**. Their official docs (cursor.com, docs.cursor.com and docs.windsurf.com) could not be fetched from this environment, because the network proxy refused the connection. No other source was used. Real repos agree with the modelled frontmatter but cannot confirm how files are loaded. trigger.dev's seven `.cursor/rules/*.mdc` files use `alwaysApply: true`, `alwaysApply: false` with `globs`, block-list `globs`, and `description` only, all of which the cursor entry reads. None of the seven repos has a `.cursorrules`, `.windsurfrules` or `.windsurf/rules/` file. To confirm the entries, allow those hosts and read the rules pages.

## Precision test and how to re-run

- `node packages/docs/test/dogfood/fetch.mjs` fetches each pinned commit (`--depth 1`) into `$CRASHDUMMY_DOGFOOD_DIR`, by default `<tmpdir>/crashdummy-dogfood`.
- `pnpm test:dogfood` runs `packages/docs/test/dogfood.test.ts`, which re-runs the report on each checkout. It has its own vitest config, kept out of `pnpm test` so the large repos never load the CPU beside the unit suite; CI runs it as its own step. It fails when a finding labelled false positive is still reported, or when a finding has no verdict. It is skipped locally without checkouts and required in CI, where the checkouts are cached by the hash of `verdicts.json`.
- `node bench/docs.mjs [path ...]` runs the speed bench and times any extra paths.
