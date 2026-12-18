# Dogfood results: crashdummy docs v0 (CD-34)

crashdummy docs v0 was run on this repo and on six open-source repos that keep agent files: AGENTS.md, CLAUDE.md, Claude rules and skills, Cursor rules and Copilot instructions. Every finding got a manual verdict. Every one of the 84 findings was a true positive. The tool takes under 100 ms on a normal repo. It is still too slow on large monorepos.

CD-36 re-ran the set after discovery started following symlinked skill folders (gap 1 below, now fixed). CD-37 re-ran it after discovery started following Cursor `mdc:` links (gap 2, now fixed). The numbers in the tables are from the CD-37 run, measured on 2026-12-18 at commit `58011869926a` of the CD-37 branch (built bin, the six checkouts below).

Spec: [§11](spec.md#11-verification) rows 2, 5 and 6, [§10](spec.md#10-non-functional), [§14](spec.md#14-concerns) concern 1. Labels: [`packages/docs/test/dogfood/verdicts.json`](../../packages/docs/test/dogfood/verdicts.json).

## Repos

The first runs used the built bin of CD-34 (CD-33 merged in); the tables show the CD-37 re-run. The checkouts were shallow clones at the commits below. Only finding locations and verdicts are committed, never repo content.

| Repo                                                                                          | Commit         | Agent files (always / conditional / on demand) | Always-loaded tokens | Score | Findings |
| --------------------------------------------------------------------------------------------- | -------------- | ---------------------------------------------- | -------------------- | ----- | -------- |
| [latir/crashdummy](https://github.com/latir/crashdummy)                                       | `9598578855ac` | 1 (1 / 0 / 0)                                  | ~974                 | 100   | 0        |
| [vercel/ai](https://github.com/vercel/ai)                                                     | `79c87ff7263c` | 33 (1 / 3 / 29)                                | ~4,979               | 100   | 0        |
| [getsentry/sentry-javascript](https://github.com/getsentry/sentry-javascript)                 | `959720d03111` | 57 (1 / 2 / 54)                                | ~2,203               | 100   | 4        |
| [modelcontextprotocol/typescript-sdk](https://github.com/modelcontextprotocol/typescript-sdk) | `afbf9de83032` | 2 (1 / 1 / 0)                                  | ~320                 | 100   | 0        |
| [triggerdotdev/trigger.dev](https://github.com/triggerdotdev/trigger.dev)                     | `44705fe82631` | 41 (5 / 20 / 16)                               | ~4,626               | 100   | 5        |
| [twentyhq/twenty](https://github.com/twentyhq/twenty)                                         | `172ab48db6e1` | 21 (2 / 17 / 2)                                | ~1,909               | 100   | 44       |
| [mastra-ai/mastra](https://github.com/mastra-ai/mastra)                                       | `8e5d9b89d55b` | 171 (2 / 42 / 127)                             | ~1,998               | 100   | 31       |

Full commit SHAs are in `verdicts.json`.

What CD-36 changed in this table:

- **ai and sentry** now count the skills behind their symlinked `.claude/skills` folders: 28 skill files in ai and 54 in sentry. Always-loaded tokens rose by the skills' descriptions: ai from ~4,179 to ~4,979 (+19%), sentry from ~1,418 to ~2,203 (+55%).
- **twenty** fell from ~3,673 to ~1,909. Its root `AGENTS.md` is a symlink to `CLAUDE.md`, and each real file now counts once in the totals (spec §5, aliases); before, the one file counted twice. mastra's on-demand total fell the same way (its `docs/styleguides` files are symlinks); its always-loaded total did not change.

What CD-37 changed in this table:

- **trigger.dev** now counts the three files its Cursor rules link with `mdc:` (`ai/references/repo.md`, `tests.md`, `migrations.md`): 38 agent files become 41, and on-demand tokens rise from ~26,573 to ~29,054. They count as on demand, as Cursor's docs say a file a rule references is not inlined into the prompt: the agent reads it with its tools when it needs it ([Registry](#registry)). Always-loaded tokens and the score do not change. Four new findings, all true (below).
- No other repo has an `mdc:` link in a Cursor rule; their rows are unchanged.

## Findings and verdicts

| Rule                   | Findings | True positives | False positives |
| ---------------------- | -------- | -------------- | --------------- |
| `stale/missing-path`   | 9        | 9              | 0               |
| `stale/missing-script` | 0        | n/a            | n/a             |
| `stale/missing-symbol` | 1        | 1              | 0               |
| `duplicate/section`    | 74       | 74             | 0               |
| **All**                | **84**   | **84**         | **0**           |

Precision is 100% on the labelled set (spec §11 bar). One check was narrowed for precision in CD-36 (below).

- **Stale paths (9, all true).** trigger.dev's `internal-packages/run-engine/AGENTS.md` names `src/locking.ts`, which has moved to `src/engine/locking.ts`. Its `.cursor/rules/webapp.mdc` links four `mdc:` targets that are gone (CD-37): `realtimeClient.server.ts` and `realtimeClientGlobal.server.ts` (the realtime client now lives in `app/services/realtime/`), and `app/v3/eventRepository.server.ts` twice (it moved into `app/v3/eventRepository/`; the rule repeats that bullet). In mastra, a skill reference and a skill name files that are gone (`apply-builder-defaults.ts`, a `runtime.ts`), and `docs/CONTRIBUTING.md` lists a `guides/` folder that does not exist next to `docs/`, `models/` and `reference/`. In sentry, the vendored dotagents skill says `.cursor/skills/` links to `.agents/skills/`; `agents.toml` lists Cursor, but the checkout has no `.cursor/skills`.
- **Stale symbol (1, true).** sentry's `write-tests` skill names `clearGlobalScope()` next to `packages/core/test/testutils.ts`. That file exports `resetGlobals` and a version gate; no `clearGlobalScope` exists anywhere in the JS/TS code.
- **Duplicates (74, all true).** In sentry, two skill-creator HTML assets repeat the same `escapeHtml` helper word for word (on-demand, so not dead). In twenty, seven app folders each have byte-identical AGENTS.md and CLAUDE.md files, and a scaffold template repeats them except for one clause. In mastra, a skill reference is a byte-identical copy of `docs/styleguides/DIAGRAM.md`, a skill repeats its reference's priority table, and SDK packages and templates repeat paragraphs. All the copies are in conditional or on-demand files, so none is dead text and every score stays 100 (spec §7).
- **No findings from `stale/missing-script`, one from `stale/missing-symbol`.** Their precision on real repos is barely shown yet. One cause: the clones have no `node_modules`, so `pnpm x` and `yarn x` are never flagged (spec §6, binaries), and only `npm run` and `pnpm run` forms are checked.

## Gaps found (not false positives)

These are places where the tool counts too little, not too much. None of them is a false positive, so none is fixed here. Each needs a decision.

1. **Symlinked skill folders were not followed (fixed in CD-36).** vercel/ai links `.claude/skills` to `skills/`, and sentry-javascript links it to `.agents/skills/`. Discovery never followed a symlinked directory, so those skills were not seen, though their descriptions are loaded on every session. CD-36 follows a symlinked directory whose real path stays inside the root (never out of it, never into a loop), resolves relative links from the real path, and counts each real file once (spec §3, §5). Always-loaded tokens rose as predicted: ai from ~4,179 to ~4,979 (+19%), sentry from ~1,418 to ~2,203 (+55%).
   - The new files brought four new findings in sentry, all true (above). Two more would have been false: the vendored dotagents skill lists paths its tool writes, "Regenerate `.agents/.gitignore`" and a list under "MCP configs are written per-agent in the appropriate format:" (`.cursor/mcp.json`, `.vscode/mcp.json`, `.cursor/hooks.json`). `stale/missing-path` now reads `regenerate` and `written` as creation verbs, and a list item under a lead-in that ends with `:` and has a creation verb as a path to create (spec §6).
2. **Cursor `mdc:` links were not followed (fixed in CD-37).** trigger.dev's always-applied Cursor rules are one-line pointers such as `[repo.md](mdc:ai/references/repo.md)`. The `mdc:` scheme read as a URL, so the linked files were neither counted nor checked. CD-37 reads an `mdc:` link in a Cursor rule as a repo path from the report root (spec §3): `.md` targets are on-demand agent files and every target is checked by `stale/missing-path`. trigger.dev's three linked guides are now counted (on demand) and four stale targets in `webapp.mdc` are reported, all true. Its `mdc:` link to `api.v1.tasks.$taskId.trigger.ts` (a Remix route name) is skipped, as `$` is a placeholder character in link targets; the file exists anyway.

## Speed

Time is the median of 11 runs of the built bin with `--format json`, Node startup included (`node bench/docs.mjs` with the six checkouts as extra paths). "CD-34" is the table CD-34 recorded, on a busier 4-core machine. "Now" was measured on 2026-12-18 at commit `58011869926a` of the CD-37 branch, on another 4-core machine; file counts are `git ls-files` at the pinned commits (JS/TS: `.js .jsx .mjs .cjs .ts .tsx .mts .cts`).

| Target                         | Files in repo | JS/TS files | CD-34    | Now       |
| ------------------------------ | ------------- | ----------- | -------- | --------- |
| 10 agent files (bench, budget) | 13            | 2           | 118 ms   | **76 ms** |
| crashdummy (bench, budget)     | n/a           | n/a         | 102 ms   | **76 ms** |
| typescript-sdk                 | 1,267         | 802         | 161 ms   | 130 ms    |
| sentry-javascript              | 12,375        | 9,946       | 423 ms   | 580 ms    |
| ai                             | 10,569        | 8,549       | 435 ms   | 514 ms    |
| trigger.dev                    | 9,581         | 7,223       | 750 ms   | 563 ms    |
| twenty                         | 49,985        | 43,706      | 1,536 ms | 1,118 ms  |
| mastra                         | 28,360        | 23,301      | 2,585 ms | 1,922 ms  |

- **CD-37 against main, same machine.** The build of main just before CD-37 (`c640810`) ran the same bench in the same session: 72 and 68 ms on the budget cases, and 112, 541, 488, 570, 1,147 and 2,085 ms on the six repos in table order. Three interleaved rounds of 21 runs each put both builds at 66 to 84 ms on the budget cases, so the differences are noise. Following `mdc:` links adds one path test per agent file and one regex per link destination in Cursor rules.
- **sentry-javascript and ai are slower than in CD-34** because CD-36 made them audit 54 and 28 more skill files (below). The other repos are faster mainly because this machine is less loaded: compare main's own times above.
- **The budget is met where the bench measures it**: 10 agent files and this repo both run in about 75 ms (about 100 ms in CD-34). CI runs the bench, and it fails at 300 ms.
- **What changed in CD-34.** On ai, `stale/missing-symbol` took ~480 of ~700 ms. It searched the whole JS/TS tree for every backticked name, but a name can only be reported when it is a near miss of an export or sits next to a named file. Now the export shortlist runs first. The search covers only names that could be reported, and it drops each name once found. The export scan jumps from one `export` to the next instead of trying a multiline regex at every position. Output is unchanged on every fixture and all seven repos, and a differential test pins the export scanner to the old regex.
- **Large monorepos (8,500+ JS/TS files) are outside the budget.** The 300 ms budget (spec §10) is scoped to the bench cases: 10 agent files and this repo. On large monorepos, walking the tree, running `git ls-files` and reading every JS/TS file once (for the export shortlist) dominate; on twenty, reading 43,706 files alone takes about 0.5 s. This is a known limit, tracked in CD-35 with the CD-34 timings as its baseline. Options there include reading sources in parallel or from a `git grep` prefilter, or making the symbol search opt-in past a size (`stale/missing-symbol` reported one finding on these repos).
- **CD-36 (symlinked skill folders).** On another machine (median of 11, the CD-36 build against main just before it): the two budget cases are unchanged (75 and 80 ms against 78 and 67 ms, within noise), as are trigger.dev, mastra and typescript-sdk, which have no symlinked folders. sentry-javascript went from 290 to 527 ms and ai from 316 to 508 ms: they now audit 54 and 28 more skill files (~114,000 and ~35,000 more on-demand tokens), so the duplicate check compares more sections and the symbol search looks for more names. The walk itself costs no more: following a link is one `realpath` per symlink, and a tree without symlinks takes the same path as before.

## Outcome check (§11 row 6)

The check could not be shown on crashdummy. The report has nothing to act on: one always-loaded file (CLAUDE.md, ~974 tokens), 0 findings and a score of 100. Running the tool at every commit that changed CLAUDE.md (`811ee11`, `2c9ef29`, `99d1886`, `8c38791`, `0b51da2`) also gives 0 findings and 100 each time. None of the six other repos has dead always-loaded text either, because their findings sit in conditional or on-demand files. So the loop "act on the report, see the score rise" has no input yet. The only remaining lever is to trim CLAUDE.md, which is an owner decision, not a report finding. This row stays open until a repo with dead always-loaded text turns up.

## Registry

CD-34 left the Cursor and Windsurf entries provisional: their official docs (cursor.com, docs.cursor.com and docs.windsurf.com) could not be fetched from its environment, because the network proxy refused the connection. Real repos agree with the modelled frontmatter but cannot confirm how files are loaded. trigger.dev's seven `.cursor/rules/*.mdc` files use `alwaysApply: true`, `alwaysApply: false` with `globs`, block-list `globs`, and `description` only, all of which the cursor entry reads. None of the seven repos has a `.cursorrules`, `.windsurfrules` or `.windsurf/rules/` file.

CD-37 read Cursor's rules page on 2026-12-18. <https://cursor.com/docs/context/rules> answers with a 308 redirect to <https://docs.grok.com/build/agents-window/rules>, now a "Grok Build" docs site; that URL is the entries' `source`.

- **`.cursor/rules` is verified.** The page's table matches the `cursor-rules` load rule exactly: `alwaysApply: true` "Always included. Globs and description are ignored."; with globs "Auto-attached when a matching file is in context."; a description and no globs "Agent reads the description and pulls the rule in when relevant."; neither "Included only when you @-mention the rule in chat." The entry is no longer provisional.
- **`mdc:` targets are on demand, as documented.** The page does not name `mdc:`, but says under "Referencing files from a rule": "Agent reads the file with its tools when it needs the content. The file's contents are not inlined into the prompt, and this is the same in the editor, the Grok Build TUI, and Cloud Agents." So trigger.dev's always-loaded total is not understated by its linked guides.
- **Still provisional:** `.cursorrules` (the page does not mention it) and both Windsurf entries (docs.windsurf.com still unread).

## Precision test and how to re-run

- `node packages/docs/test/dogfood/fetch.mjs` fetches each pinned commit (`--depth 1`) into `$CRASHDUMMY_DOGFOOD_DIR`, by default `<tmpdir>/crashdummy-dogfood`.
- `pnpm test:dogfood` runs `packages/docs/test/dogfood.test.ts`, which re-runs the report on each checkout. It has its own vitest config, kept out of `pnpm test` so the large repos never load the CPU beside the unit suite; CI runs it as its own step. It fails when a finding labelled false positive is still reported, or when a finding has no verdict. It is skipped locally without checkouts and required in CI, where the checkouts are cached by the hash of `verdicts.json`.
- `node bench/docs.mjs [path ...]` runs the speed bench and times any extra paths.
