# Dogfood results: crashdummy docs v0 (CD-34, CD-35, CD-41, CD-42, CD-44, CD-53)

crashdummy docs v0 was run on this repo and on six open-source repos that keep agent files: AGENTS.md, CLAUDE.md, Claude rules and skills, Cursor rules and Copilot instructions. Every finding got a manual verdict. Every one of the 84 findings was a true positive. The tool takes under 100 ms on a normal repo. It is still too slow on large monorepos.

CD-41 added eight more repos, chosen for formats the first set lacked: nested AGENTS.md and CLAUDE.md, GEMINI.md, Cursor skills, Claude commands, Windsurf rules and `.cursorrules`. The first run on them found 3 missed formats and 42 false positives (precision 98.1% on 2,184 findings); all are fixed test-first, and the 15-repo set now has 2,266 findings, every one a true positive. See [Second round (CD-41)](#second-round-cd-41).

CD-35 records large-repo timings with a per-phase breakdown in `bench/docs-history.jsonl`, measures three ways to speed them up and keeps the current behaviour. See [Large repos (CD-35)](#large-repos-cd-35).

CD-44 makes the large repos faster with output-identical changes: mastra 2,390 to 1,908 ms, packmind 1,850 to 1,376 ms, twenty 1,465 to 1,440 ms (median wall time, same session); every report of the 15 repos is byte-identical. See [Speed-ups (CD-44)](#speed-ups-cd-44).

CD-42 reports a whole copied agent file once instead of once per section (spec §7). On the same 15 repos the findings drop from 2,266 to 695 (duplicates 2,171 to 600), with every score and token total unchanged. See [Whole copied files (CD-42)](#whole-copied-files-cd-42).

CD-53 discovers four formats CD-41 left out, each from its official doc: Claude Code and Cursor subagents (`.claude/agents/`, `.cursor/agents/`) and Copilot and OpenCode skill folders (`.github/skills/`, `.opencode/skills/`). Three repos gain 197 agent files (packmind 193, trigger.dev 3, cadt 1); packmind's always-loaded total rises from ~9,286 to ~13,123 tokens. The 209 new findings are copies of findings already labelled, all true positives. Nested `.cursor/rules`, `.gitlab/duo/skills`, `.cursor/commands` and nested `.claude/commands` stay out: no doc says they load. See [Agent definitions and skill folders (CD-53)](#agent-definitions-and-skill-folders-cd-53).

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

Full commit SHAs are in `verdicts.json`. CD-41 changed three of these rows (ai, sentry, mastra); the current numbers are in [Second round](#second-round-cd-41).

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

## Second round (CD-41)

Measured on 2026-12-22 with the built bin of the CD-41 branch. Commits are each repo's default-branch HEAD that day. All eight repos have agent files the tool discovers and are mainly JS/TS (cadt, the one plain-JS repo, has 704 JS files out of 793), so none was dropped.

### Repos

| Repo                                                                                      | Commit         | Formats                                                         | Agent files (always / conditional / on demand) | Always-loaded tokens | Score | Findings |
| ----------------------------------------------------------------------------------------- | -------------- | --------------------------------------------------------------- | ---------------------------------------------- | -------------------- | ----- | -------- |
| [PackmindHub/packmind](https://github.com/PackmindHub/packmind)                           | `8047be6447b1` | nested AGENTS.md + CLAUDE.md, Claude/Cursor rules, 3 skill dirs | 406 (2 / 62 / 342)                             | ~9,286               | 97    | 1,881    |
| [felipebarcelospro/igniter-js](https://github.com/felipebarcelospro/igniter-js)           | `712aa4c974d9` | GEMINI.md, nested AGENTS.md, Cursor rules, Copilot              | 21 (6 / 15 / 0)                                | ~40,911              | 99    | 259      |
| [Chia-Network/cadt](https://github.com/Chia-Network/cadt)                                 | `607a7f29c47e` | Cursor `.mdc` rules, `.cursor/skills`                           | 5 (2 / 0 / 3)                                  | ~599                 | 100   | 0        |
| [livestorejs/livestore](https://github.com/livestorejs/livestore)                         | `b7e3d4a77712` | Cursor `.mdc`, AGENTS.md, Claude command                        | 5 (2 / 0 / 3)                                  | ~1,850               | 100   | 2        |
| [icflorescu/mantine-datatable](https://github.com/icflorescu/mantine-datatable)           | `f2442a32f22a` | `.github/copilot-instructions.md`, AGENTS.md                    | 2 (2 / 0 / 0)                                  | ~1,584               | 100   | 0        |
| [bamlab/flashlight](https://github.com/bamlab/flashlight)                                 | `5eeee8a8a8f6` | `.claude/skills`, `.claude/rules`                               | 78 (5 / 0 / 73)                                | ~3,842               | 100   | 0        |
| [seontechnologies/playwright-utils](https://github.com/seontechnologies/playwright-utils) | `fac6dda11a5b` | `.windsurf/rules`, AGENTS.md, CLAUDE.md                         | 3 (3 / 0 / 0)                                  | ~3,368               | 100   | 0        |
| [niklasramo/dragdoll](https://github.com/niklasramo/dragdoll)                             | `7c108a170f07` | `.cursorrules`, AGENTS.md, CLAUDE.md                            | 9 (3 / 0 / 6)                                  | ~1,117               | 100   | 0        |

The first seven repos, re-run with the CD-41 fixes:

| Repo              | Agent files (always / conditional / on demand) | Always-loaded tokens | Score | Findings | Change                                                                                                                                                                                  |
| ----------------- | ---------------------------------------------- | -------------------- | ----- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| crashdummy        | 1 (1 / 0 / 0)                                  | ~974                 | 100   | 0        | none                                                                                                                                                                                    |
| ai                | 55 (1 / 3 / 51)                                | ~4,979               | 100   | 0        | `.agents/skills` (a link to `skills/`, like `.claude/skills`) is now a Cursor skill folder: 22 more paths to the same files, counted once, so no token changes                          |
| sentry-javascript | 108 (1 / 2 / 105)                              | ~2,203               | 100   | 6        | `.agents/skills`, the real folder `.claude/skills` links to, is now discovered: its stale path and symbol are reported on both paths, and the two duplicates move to the `.agents` path |
| typescript-sdk    | 2 (1 / 1 / 0)                                  | ~320                 | 100   | 0        | none                                                                                                                                                                                    |
| trigger.dev       | 41 (5 / 20 / 16)                               | ~4,626               | 100   | 5        | none                                                                                                                                                                                    |
| twenty            | 21 (2 / 17 / 2)                                | ~1,909               | 100   | 44       | none                                                                                                                                                                                    |
| mastra            | 193 (2 / 42 / 149)                             | ~2,644               | 100   | 69       | 14 `.claude/commands` (descriptions ~396 tokens) and 8 `.agents/skills` files (~250) are now discovered; 38 new duplicates, all true (commands repeating a skill, copied skills)        |

### Findings and precision

| Repo          | First run: findings | False positives | Precision | Now: findings (all true) |
| ------------- | ------------------- | --------------- | --------- | ------------------------ |
| packmind      | 1,906               | 25              | 98.7%     | 1,881                    |
| igniter-js    | 268                 | 9               | 96.6%     | 259                      |
| livestore     | 3                   | 1               | 66.7%     | 2                        |
| flashlight    | 7                   | 7               | 0%        | 0                        |
| other four    | 0                   | 0               | n/a       | 0                        |
| **New eight** | **2,184**           | **42**          | **98.1%** | **2,142**                |

"First run" is after the discovery fixes below, before the check fixes. The 42 false positives are recorded in `verdicts.json` with the verdict `false-positive`, so `pnpm test:dogfood` fails if one comes back. By rule, the 2,142 true positives are 2,059 `duplicate/section`, 82 `stale/missing-path` and 1 `stale/missing-script`; the false positives were 35 `stale/missing-path` and 7 `stale/missing-symbol`. Across all 15 repos: 2,266 findings, all true (2,171 duplicates, 92 stale paths, 2 stale symbols, 1 stale script).

- **Duplicates (2,059, all true).** 1,964 of the 2,059 are word for word the same as their related copy once whitespace is collapsed (checked by script); the other 95 were checked by kind of pair, reading at least one of each kind side by side. packmind keeps each skill three times (`.claude/skills`, `.cursor/skills`, `.agents/skills`) and renders each coding standard into `.packmind/standards`, `.claude/rules`, `.cursor/rules`, `.github/instructions` and the AGENTS.md beside them. igniter-js copies one AGENTS.md template into six starters (and into GEMINI.md), and keeps its writing guide both as Cursor rules and as Copilot instructions. Dead text: igniter-js's two Copilot instruction files repeat a style section that Copilot loads twice, and so do its two always-applied Cursor rules (~188 tokens); with the stale lines in its always-loaded AGENTS.md and GEMINI.md that makes ~292 dead tokens, score 99. packmind's dead text is a stale path in an always-loaded skill description, in the `.claude` and `.cursor` copies (~312, score 97).
- **Stale paths (82, all true).** packmind is the open-source mirror of a product with proprietary packages: its skills name `packages/amplitude`, `packages/linter`, `packages/recipes`, a `apps/mcp-server/` and workflows that are not in the repo, and versioned playbook files link `../references/x.md` one level short. igniter-js's starters link `igniter-js/packages/core/...` with the repo name in front (24 links that resolve nowhere), describe a `src/providers/igniter.provider.tsx` none of them has, and name a `.github/instructions/copilot.instructions.md` and an `mcp.adapter.ts` that are gone. livestore's context tree lists two folders as still to be absorbed that are already gone.
- **Stale script (1, true).** igniter-js's GEMINI.md documents `npm run publish:packages`; the root `package.json` has no such script. It is the first script finding on any repo.

### False positives fixed

Each was fixed with a failing test first (`packages/docs/test/stale-paths-scripts.test.ts` and `missing-symbol.test.ts`, describe blocks named "CD-41"), spec [§6](spec.md#6-staleness-cd-30-cd-31).

1. **The text says the path may not exist (8).** igniter-js "`src/types.ts` (if it exists)"; packmind "Read `.claude/skills/x/SKILL.md` (if it exists)", "no `apps/doc/concepts/workflow-management.mdx` exists" and "Package `packages/linter` exists but …" (hypothetical audit findings), and "There is intentionally no `apps/playground/CLAUDE.md`" (wrapped onto the line before). Tests: "a parenthetical right after the span that creates it or makes it optional", "a span the sentence says does not exist, or whose existence it tests", "\"no\" or \"e.g.\" at the end of the line before a span that starts its line".
2. **A path to create (12).** igniter-js "`src/__tests__/factory.test.ts` (or create it)"; livestore "`.decisions/mapping.md` (created on first rename)"; flashlight's vendored ADR skill says "Create the `docs/adr/` directory lazily" and its other skills name `docs/adr/` as where ADRs live (7); igniter-js names one test file "(or create it if it doesn't exist)" and again later on its own. A path any agent file says to create is now not stale anywhere in the report. A path the text only says is optional stays local, so packmind's hypothetical `packages/linter` does not hide product-map's real reference to the gone package. Tests: "a path some agent file says to create is not stale anywhere in the report", "a path the text only says may not exist still counts elsewhere".
3. **Examples (12 paths, 3 symbols).** packmind's generic playbook: "(e.g. `packages/api/.claude/rules/packmind/`, `apps/backend/.claude/commands/`)", "(e.g. `scripts/rotate_pdf.py`)", and the naming example "`{Entity}Service` (e.g., `StandardService`, `RuleService`)", which `stale/missing-symbol` read as a typo of `RulesService`. Tests: "spans in an e.g. list are examples", "a name to create, or an example after e.g., is silent".
4. **A symbol to create (4).** igniter-js's starters: "Open `src/igniter.router.ts` and register the new `productsController`", a controller the generator in the step before creates. Test: "a name to create, or an example after e.g., is silent".
5. **Directory-only ignores (3).** packmind's `apps/e2e-tests/test-results/` and `.claude/plans/` match `test-results/` and `.claude/plans/` in `.gitignore`, patterns that match only a directory; the check asked git without the trailing slash. Test: "a directory written with a trailing slash is checked against directory-only ignores".

The two judgement calls left as true: igniter-js "Images go in `apps/www/public/blog/`" (no such folder, and no post uses one) and livestore's "Absorbs (over time)" column (the folders were absorbed and removed, the table not updated).

### Discovery check

Each repo's tracked files were compared with the report's files and load types, against the harness docs the registry cites. Three documented formats were missed; each was fixed test-first (`packages/docs/test/discover.test.ts`, describe "formats missed on the CD-41 dogfood repos"), spec [§3](spec.md#3-discovery-and-the-harness-registry-cd-28):

- **Cursor skills** (cadt `.cursor/skills/`, packmind `.cursor/skills/` and `.agents/skills/`). Cursor's skills page (<https://docs.grok.com/build/agents-window/skills>, where cursor.com now redirects, read 2026-12-22) lists both folders, at any depth; descriptions are presented to the agent. New registry entry `cursor-skills`, loaded as Claude skills are. Test: "Cursor skill folders: .cursor/skills and .agents/skills, root and nested".
- **Nested `.claude/rules`** (packmind `apps/*/.claude/rules/` and `packages/**/.claude/rules/`, 20 files). Claude Code's memory page: "A subdirectory's .claude/rules/ files load on demand, like that subdirectory's CLAUDE.md". Now conditional. Test: "a .claude/rules directory below the root is conditional, like a nested CLAUDE.md".
- **Claude commands** (livestore `.claude/commands/update-deps.md`). Claude Code's skills page: commands are "merged into skills" and "Claude can invoke them", so the description is always loaded. New entry `claude-commands`. Test: "a .claude/commands file is a skill: body on-demand, description always".

The rest matched: root and nested AGENTS.md, CLAUDE.md and GEMINI.md, `@AGENTS.md` imports (dragdoll, flashlight), Cursor rules by `alwaysApply`/`globs`/`description`, Copilot instructions by `applyTo`, skills with `disable-model-invocation` (15 of flashlight's 28), and links into `docs/` (dragdoll) and `context/` (livestore) as on demand. Files present but not discovered, left as gaps because no doc the registry cites defines them (each needs a registry decision):

- **Subagents**: `.claude/agents/` (packmind; trigger.dev in the first set) and `.cursor/agents/` (cadt). Their descriptions are likely in context on every session. _Discovered since CD-53._
- **Nested Cursor rule folders**: igniter-js keeps 92 rules in six `apps/*/.cursor/rules/` folders, packmind rules in seven nested folders. Cursor's rules page names only `.cursor/rules`, not nested project folders. _Still not discovered (CD-53)._
- **Other skill folders**: packmind's `.github/skills/`, `.gitlab/duo/skills/` and `.opencode/skills/`; `.cursor/commands/` (trigger.dev, mastra); nested `packages/.claude/commands/` (packmind), not documented for commands. _CD-53 discovers `.github/skills/` and `.opencode/skills/`; the rest stay out._
- Correctly skipped: nested `.github/instructions/` (Copilot reads the root `.github` only), `.claude/settings.json`, hooks and `.cursor/mcp.json` (not agent text).

### What the provisional entries showed

- **Windsurf** (playwright-utils). Its one rule, `.windsurf/rules/playwright.md`, uses `trigger: always_on`, the key and value the `windsurf-rules` entry reads, so it is always loaded (~1,630 tokens). It links `CLAUDE.md`, which therefore also carries the `windsurf-rules` harness and the provisional flag, though Claude Code loads it always on its own. There is no `.windsurfrules`. The docs (docs.windsurf.com, now redirecting to docs.devin.ai) could still not be read: the network proxy refuses the host. Both Windsurf entries stay provisional.
- **`.cursorrules`** (dragdoll). The file is one line, "CRITICAL: Always read @AGENTS.md before starting work!" (~14 tokens, always). Cursor's `.cursorrules` entry does not follow `@` imports, which is right here: the text asks the agent to read AGENTS.md, and AGENTS.md is always loaded anyway. Cursor's rules page still does not mention `.cursorrules`, so the entry stays provisional. Real repos now use it as a pointer to AGENTS.md, not as a rule file.

### Speed

Median of 5 runs of the built bin (`node bench/docs.mjs --runs 5 <checkouts>`), Node startup included, on a 4-core machine shared with other work (the two budget cases ran at 100 and 101 ms in the same session, against about 75 ms on a quiet machine).

| Repo              | Files in repo | JS/TS files | Agent files | Time     |
| ----------------- | ------------- | ----------- | ----------- | -------- |
| playwright-utils  | 402           | 284         | 3           | 92 ms    |
| mantine-datatable | 435           | 294         | 2           | 129 ms   |
| dragdoll          | 556           | 322         | 9           | 159 ms   |
| livestore         | 1,986         | 1,244       | 5           | 160 ms   |
| cadt              | 793           | 704         | 5           | 164 ms   |
| flashlight        | 504           | 194         | 78          | 341 ms   |
| igniter-js        | 1,211         | 781         | 21          | 563 ms   |
| packmind          | 5,275         | 3,938       | 406         | 1,826 ms |

- The time follows agent text more than repo size: flashlight (194 JS/TS files, 78 agent files) is slower than livestore (1,244 and 5), and packmind reported 1,832 duplicates (369 since CD-42) over ~465,000 tokens of agent text. On packmind the branch is slower than main (about 1.25 s, same session) because it now audits 406 agent files instead of 180.
- The CD-41 check changes cost nothing measurable on the first seven repos (main against the branch, median of 5, same session, within ±10%); mastra and sentry audit more files, as above.
- Large repos stay outside the 300 ms budget (spec §10, CD-35).

## Whole copied files (CD-42)

Repos that mirror skills across harness folders got one `duplicate/section` finding per section per copy: real copies, but an unreadable report. CD-42 reports two agent files that are copies of each other as a whole with one finding per file (spec §7). Measured on 2026-12-22, built bin of `origin/main` (`1f82f3e`) against the CD-42 branch, same pinned commits.

| Repo              | Duplicates before | After | Whole-file findings | Score (both) | Always-loaded / dead tokens (both) |
| ----------------- | ----------------- | ----- | ------------------- | ------------ | ---------------------------------- |
| packmind          | 1,832             | 369   | 260                 | 97           | 9,286 / 312                        |
| igniter-js        | 227               | 193   | 2                   | 99           | 40,911 / 292                       |
| mastra            | 66                | 20    | 12                  | 100          | 2,644 / 0                          |
| twenty            | 44                | 16    | 14                  | 100          | 1,909 / 0                          |
| sentry-javascript | 2                 | 2     | 0                   | 100          | 2,203 / 0                          |
| other ten         | 0                 | 0     | 0                   | as before    | as before                          |

- **Scores and totals are unchanged on all 15 repos.** A script ran both builds with `--format json` and compared `score` and every `totals` field (`alwaysLoadedTokens`, `conditionalTokens`, `onDemandTokens`, `deadTokens`) per repo: all identical. Stale findings are identical too; only `duplicate/section` counts drop. The sum of duplicate findings' `deadTokens` is also the same (188 on igniter-js, 0 elsewhere): a whole-file finding carries the sum of its sections' dead tokens, and its dead lines are those sections' lines.
- **Precision.** All 288 whole-file findings are true positives. A script compared each file with its related copy, frontmatter dropped and whitespace collapsed: 282 are the same text. The other 6 were read side by side: packmind's versioned `create-items.md` copies (0.23.0 and 0.35.0) differ only in the version in headings and the command name in fenced code, neither compared; mastra's `document.md` and `make-moves.md` commands are one template that differs in the title and in one short Stage 3 line, too short to compare. They replace 1,859 per-section findings, all true positives: in `verdicts.json` 288 of those verdicts (at each file's first section) are relabelled as whole-file findings and the other 1,571 removed.
- **What stays per section.** Partial copies: igniter-js's six starter AGENTS.md files are variants of one template, and its writing guide is longer as a Cursor rule than as Copilot instructions, so 193 of its 227 findings stay; only `apps/starter-nextjs` AGENTS.md and CLAUDE.md (43 sections, the same text) collapse. packmind's remaining 369 are standards rendered into rules and AGENTS.md beside other text, and partial skill copies.
- **Recall fill.** On the first try packmind only dropped to 1,636: many sections of its mirrored skills are word for word the same yet were never paired, because every word is too common to index (the posting cap, spec §7 Scale) or because short sentences match nothing, not even themselves. The whole-file decision now also counts a section covered when the other file has the same normalized text or a section that matches it in full. This only decides the report's shape; dead text still comes from found pairs, which is why the totals cannot move. Tests: "identical text that scores below the threshold still makes a whole copy", "a pair the candidate index missed is compared in full for the whole-file decision".
- **Speed.** Median of 5 runs, main against the branch, same session: this repo 78 / 80 ms, packmind 1,432 / 1,437 ms, igniter-js 459 / 453 ms, mastra 2,129 / 2,085 ms, twenty 1,208 / 1,257 ms. No measurable cost.
- **Copilot round 1 on PR #52.** The fill compared an unpaired section with every section of the other file, quadratic per file pair; it now searches a prefix index built over the two files alone (spec §7). A whole-file finding now starts at the file's first compared section even when that section has no found pair, so it matches the other side's `related` line and the agent format says the pair once: 106 whole-file verdicts moved to that line (twenty 14, packmind 90, igniter-js 2), each checked against its partner. Every dogfood report is otherwise byte-identical; packmind median of 5 is 1,763 ms before and 1,622 ms after (noise).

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
- **Large monorepos (8,500+ JS/TS files) are outside the budget.** The 300 ms budget (spec §10) is scoped to the bench cases: 10 agent files and this repo. On large monorepos, walking the tree, running `git ls-files` and reading every JS/TS file once (for the export shortlist) dominate; on twenty, reading 43,706 files alone takes about 0.5 s. This is a known limit; CD-35 measured it phase by phase and weighed the options ([Large repos](#large-repos-cd-35)).
- **CD-36 (symlinked skill folders).** On another machine (median of 11, the CD-36 build against main just before it): the two budget cases are unchanged (75 and 80 ms against 78 and 67 ms, within noise), as are trigger.dev, mastra and typescript-sdk, which have no symlinked folders. sentry-javascript went from 290 to 527 ms and ai from 316 to 508 ms: they now audit 54 and 28 more skill files (~114,000 and ~35,000 more on-demand tokens), so the duplicate check compares more sections and the symbol search looks for more names. The walk itself costs no more: following a link is one `realpath` per symlink, and a tree without symlinks takes the same path as before.

## Large repos (CD-35)

Measured on 2026-12-22 on a 4-core Intel Xeon at 2.1 GHz, 16 GB, Linux, Node 22.23, built bin at `936f7bc83b43` (this branch), the pinned checkouts above. This machine is slower than the CD-37 one: twenty took 1.1 s there and 1.6 s here with the same code. Every number below compares builds or options in one session on this machine.

### History and phase timings

- `CRASHDUMMY_DOCS_TIMING=1` makes the bin write one JSON line of phase self times to stderr after the report: `git`, walk, discovery, `read` (files read through the check context), each check, the `stale/missing-symbol` sub-phases, score, format. A nested phase is subtracted from its parent, so the phases add up to the run. Off by default; stdout is byte-identical either way (test), and the hook costs nothing measurable when off (main against this branch, median of 5, same session: twenty 1,926 / 1,830 ms, mastra 3,179 / 3,091 ms, this repo 123 / 120 ms).
- `node bench/docs.mjs --record` appends one JSON line per target to [`bench/docs-history.jsonl`](../../bench/docs-history.jsonl) with the date, commit, machine, the target's commit, median wall time and phase medians. Its first lines are the baseline below; record again before each release and with each speed change ([bench/README.md](../../bench/README.md)).

Median of 5 runs, in ms. "Startup" is the wall time minus the time inside the CLI (Node startup and module load). `missing-symbol` is the check's own time plus its export index, presence search and confirm sub-phases. `read` is almost all JS/TS sources, read once for the symbol check.

| Repo              | JS/TS files | Agent files | Wall  | Startup | git | Walk | Discovery | Read | missing-symbol | missing-path | duplicate | Other |
| ----------------- | ----------- | ----------- | ----- | ------- | --- | ---- | --------- | ---- | -------------- | ------------ | --------- | ----- |
| twenty            | 43,706      | 21          | 1,579 | 79      | 173 | 159  | 207       | 535  | 252            | 28           | 105       | 41    |
| mastra            | 23,301      | 193         | 2,668 | 88      | 68  | 71   | 162       | 539  | 1,185          | 223          | 246       | 86    |
| packmind          | 3,938       | 406         | 1,889 | 65      | 24  | 25   | 159       | 144  | 429            | 341          | 540       | 162   |
| sentry-javascript | 9,946       | 108         | 891   | 73      | 40  | 49   | 83        | 114  | 191            | 138          | 159       | 44    |
| ai                | 8,549       | 55          | 695   | 59      | 23  | 33   | 64        | 127  | 202            | 63           | 73        | 51    |
| trigger.dev       | 7,223       | 41          | 844   | 72      | 27  | 37   | 64        | 172  | 265            | 97           | 85        | 25    |

- **twenty: the tree and the sources.** Listing the tree (`git ls-files` for ignored paths, the walk, discovery's path matching) takes 539 ms; reading 43,658 files (146 MB of JS/TS) and scanning them for exports takes ~770 ms. No name is left to search for after the export index, so the presence search never runs.
- **mastra: the symbol search.** Reads (539 ms), the export index (406 ms) and the presence search (705 ms) are 65% of the run. The presence search is one regex of the sought names, alternated, over 192 MB; all 16 names it looks for are found in the end, some only late.
- **packmind: agent text, not the repo.** 406 agent files: `duplicate/section` (540 ms), `stale/missing-path` (341 ms) and discovery (159 ms) lead; the symbol check is 23%.

### Why long-string functions grow faster than linear

The growth tests time code at n and 8n in CPU time of the process. Linear scanners (`findMarkdownLinks` on unclosed `](`, `[[[[`, `[a](<` lines) grow 7 to 9.5×. The code-span masking behind `proseLines` and `findImports` grows 11 to 20×. Measured on the bundled functions, best of 7, with Node's GC observer:

- **Not regex backtracking:** the pure scanners stay at 7 to 9.5× at every n from 250 to 8,000; the span masker uses one linear `/`+/g` pass.
- **Not cons strings or slicing:** flattening the input first gives the same ratios (spans 12 → 17, imports 15 → 15, noise).
- **Garbage collection.** `maskCodeSpans` allocates two objects per backtick run (the match and `{ at, length }`) and keeps them all live. At small n everything fits in the young generation and the ratio is about 7×. Once the 8n run outgrows it, scavenges copy the live runs, and Node's parallel scavenger does that work on helper threads, which process CPU time counts while the GC pause stays short. With `--single-threaded-gc` the pause shows the cost: subtracting it brings spans from 14.8× to 9.1× and imports from 14.6× to 9.0×; `--max-semi-space-size=64` (no scavenge) brings imports to 9.1×. The ratio depends on where n falls against the young generation: imports grow 6.8× from 250, 9.2× from 2,000 and 20× from 8,000.
- **Consequence:** the 32× ceiling in `test/helpers/growth.ts` is right for these functions; nothing is quadratic. On the large repos the collector shows up as 100 to 320 ms of CPU-profile samples, from reading 50 to 190 MB of source text into strings.

### Options

Each measured on this machine in one session.

| Option                                       | twenty               | mastra               | packmind            | Output                                                                |
| -------------------------------------------- | -------------------- | -------------------- | ------------------- | --------------------------------------------------------------------- |
| Now (reading sources one by one, in order)   | 1,830                | 3,091                | 2,346               | as is                                                                 |
| (a) parallel reads, best variant (4 workers) | no gain (374 vs 401) | slower (421 vs 279)  | slower (179 vs 128) | same                                                                  |
| (a) `git grep` prefilter                     | no gain              | about −0.4 s at best | about −0.1 s        | same only with extra paths for untracked, symlinked and escaped names |
| (b) `stale/missing-symbol` off past a size   | 940 (−890)           | 1,049 (−2,042)       | 1,658 (−688)        | loses both true positives on the dogfood set                          |
| (c) export index cached between runs (warm)  | about −0.5 s         | about −0.4 s         | about −0.1 s        | same if invalidation is right; writes a cache                         |

- **(a) Parallel reads.** Reading every tracked JS/TS file in a script: synchronously in order, twenty 401 to 477 ms, mastra 279 to 381 ms, packmind 128 to 138 ms. `fs.promises.readFile` with 16 to 64 in flight: 3.6 to 3.9 s, 1.9 to 2.5 s, 0.4 to 0.5 s; callback `fs.readFile`: the same. Four worker threads, each reading a quarter and scanning it for exports, returning nothing: 374 to 385, 421 to 450 and 179 to 195 ms, before sending any text back. Reads do not run in parallel on this file system, and the async API pays per call. A `git grep -l` prefilter: on twenty `git grep -w -F` for three names over tracked JS/TS takes 0.66 to 0.77 s (0.37 to 0.41 s with `--threads 1`), slower than reading everything; with `--untracked`, needed because the walk includes untracked files, 7.5 s. It cannot shrink the export index (36,176 of 43,706 files contain `export`). It could shrink mastra's presence search (0.19 to 0.22 s for its names against 705 ms plus reads), but only as a superset filter that adds untracked files, files behind symlinked folders, `.fixture` files and files with `\u` escapes, read the old way.
- **(b) Opt-in past a size.** Measured by a build without the check: twenty 1,830 → 940 ms, mastra 3,091 → 1,049, packmind 2,346 → 1,658, sentry-javascript 1,239 → 797, this repo 120 → 112. Both true positives of `stale/missing-symbol` on the dogfood set (`clearGlobalScope` in sentry-javascript's mirrored write-tests skill) are in a repo with 9,946 JS/TS files, so any limit near the 8,500 files where time starts to climb would drop them. twenty would still take 940 ms: the tree alone is over the budget.
- **(c) Cache.** A prototype cache of exported names per source file, checked by `mtime` and size: 7.3 MB for twenty, 3.5 MB for mastra; a warm run loads and validates it in 288 to 291 ms on twenty (233 ms of that is one `stat` per source), 135 to 164 ms on mastra, 26 to 29 ms on packmind, against ~770, ~945 and ~220 ms for reads plus export index now. mastra's presence search still reads every source, and the first run pays for writing the cache. A cache is a file the tool writes, which [ADR 0001](adr/0001-report-only.md) rules out ("No file is created, changed or deleted under the report root or anywhere else"), and an `mtime` and size check misses an edit that keeps both.

### Decision

**Keep the current behaviour: none of (a), (b) or (c).** (a) gains nothing on this machine and adds a second code path to keep equal; (b) gives up the only true positives the symbol check has found, and twenty still misses the budget; (c) saves about half a second at the price of writing files, against ADR 0001. Large monorepos stay outside the 300 ms budget (spec §10), measured in `bench/docs-history.jsonl` so a regression shows. No behaviour changes, so there is no ADR.

The breakdown points at cheaper, output-identical work for a later ticket, each to be proven by unchanged fixtures and dogfood output (all four done in CD-44, [below](#speed-ups-cd-44)):

- `stale/missing-path` rescans every repo path once per span that is anchored but not found (`foundAsSuffix`): 341 ms on packmind, 223 ms on mastra.
- The presence search's alternation regex: 705 ms on mastra.
- Discovery tests every path against every registry pattern: 159 to 207 ms on the large repos.
- The repo index used by `stale/missing-path` walks the tree a second time instead of reusing the walk.

## Speed-ups (CD-44)

Output-identical changes aimed at the CD-35 breakdown, measured on the same 4-core machine (Intel Xeon at 2.1 GHz, 16 GB, Linux, Node 22.23). `node bench/docs.mjs --phases --runs 5` ran three times on the base build (`origin/main` at `2ff6327`, CD-35 merged) and three times on this branch, interleaved, on the pinned checkouts; each cell is the median of the three rounds of medians of 5, in ms. `missing-symbol` includes its export index and presence search; `Read` is the file reads in the checks. The machine was noisy: twenty's in-process total moved 150 ms between rounds of one build.

| Repo     | Build | Wall      | Startup | git | Walk | Discovery | Read | missing-symbol (presence search) | missing-path | duplicate | missing-script |
| -------- | ----- | --------- | ------- | --- | ---- | --------- | ---- | -------------------------------- | ------------ | --------- | -------------- |
| twenty   | base  | 1,465     | 57      | 200 | 144  | 190       | 495  | 235 (0)                          | 37           | 104       | 9              |
| twenty   | CD-44 | **1,440** | 57      | 184 | 193  | 106       | 523  | 226 (0)                          | 23           | 88        | 7              |
| mastra   | base  | 2,390     | 67      | 67  | 71   | 152       | 479  | 1,042 (610)                      | 213          | 237       | 70             |
| mastra   | CD-44 | **1,908** | 76      | 71  | 76   | 122       | 484  | 636 (278)                        | 132          | 237       | 47             |
| packmind | base  | 1,850     | 63      | 21  | 25   | 168       | 123  | 421 (202)                        | 354          | 550       | 95             |
| packmind | CD-44 | **1,376** | 53      | 22  | 28   | 131       | 123  | 350 (195)                        | 163          | 418       | 72             |

twenty's walk, git and reads are noise between rounds (the walk does the same work as before); seven interleaved single runs put its in-process total at a median of 1,418 ms (base) and 1,333 ms (CD-44). Its remaining time is fixed cost: `git ls-files` for ignored paths, the walk, and reading 146 MB of sources for the export index. The `--record` lines in [`bench/docs-history.jsonl`](../../bench/docs-history.jsonl) (commit `9ce34aa76e9b`) cover the six large repos.

What changed, in order of gain:

- **Presence search (mastra −330 ms).** One alternation regex over 190 MB, where the last names are found 144 MB in, became a sampled trigram filter (`checks/presence.ts`). Names are ASCII identifiers, so a whole-word occurrence is a whole token and two names never overlap: each can be looked for on its own. A name of 6+ characters is found by testing only the trigrams that end every `m − 2` positions (`m`, the shortest name still sought), since every occurrence covers one of them; shorter names use `indexOf`; every hit passes the regex's word-boundary and comment-line tests. A per-name `indexOf` and a hand-written tokenizer were measured first and were no faster than the regex.
- **`foundAsSuffix` (packmind and mastra, part of −190 and −80 ms in missing-path).** Each anchored span that did not exist grouped every repo path by directory; a name index built once now looks up only the entries named as the module match asks (exact names, and for an extensionless name the entries whose stem is it). `moduleMatch` holds for a directory listing when it holds for one of its names, so grouping never mattered.
- **`proseLines` memoized (packmind −100 ms across checks).** Discovery and the checks masked each agent file's fences and code spans about eight times; the result is cached per text and returned frozen.
- **Sections split once per distinct text (packmind duplicate −130 ms).** packmind's 406 agent files hold 200 distinct texts (mirrored skills and rules); units and sentences are computed once per text, word ids still per file in the same order.
- **Registry literal prefilter (discovery −30 to −85 ms).** A path without a glob's longest literal run cannot match it, so the regex runs only on paths that contain it.
- **Shared directory listings (mastra missing-path −30 ms).** The repo index of the stale checks walked the tree again; the walk and the checks now share one listing per directory in a run.
- **Export index pre-check (mastra ~−35 ms self time).** An exported name is checked by its end characters before any key string is built.

How identity was verified: before any change, the built bin's `json`, `agent` and `pretty` reports (and exit codes) of all 15 dogfood repos were saved; after each commit the same capture was compared with `diff -r`, empty every time. Fixture snapshots, the growth tests and `pnpm test:dogfood` pass unchanged. New tests pin each rewritten matcher to the old one: `presence.test.ts` (the old regex kept as the reference: word boundaries, names inside longer words, `$` and `_`, non-ASCII neighbours, comment lines, CRLF, escapes, shared trigrams, a name only in the last text, 300 random rounds, rebuild count, linear growth), `repo-suffix.test.ts` (`hasSuffix` and `foundAsSuffix` against the full scan, fixed and random trees; the shared lister), `registry.test.ts` (`entryMatches` against the plain regex for every glob) and `references.test.ts` (memoized and frozen).

## Agent definitions and skill folders (CD-53)

CD-53 read the docs for each format the CD-41 discovery check listed as present but not discovered (all read 2026-12-24), and added a registry entry only where a doc says a tool reads the folder and how. The quotes are in [spec §3](spec.md#3-discovery-and-the-harness-registry-cd-28) and in `registry.ts`.

| Format                     | Repos                 | Decision                                                                                                                                                                                                                                            |
| -------------------------- | --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `.claude/agents/`          | packmind, trigger.dev | `claude-agents` (Claude Code sub-agents page): description always at the root, conditional below, body on-demand; no `name` or no `description`: not a subagent.                                                                                    |
| `.cursor/agents/`          | cadt                  | `cursor-agents` (Cursor subagents page, now on docs.grok.com): description always, body on-demand; root folder only.                                                                                                                                |
| `.github/skills/`          | packmind              | `copilot-skills` (GitHub agent skills docs, read from the github/docs source: docs.github.com is not reachable here): description always, files on-demand; root only.                                                                               |
| `.opencode/skills/`        | packmind              | `opencode-skills` (OpenCode skills docs, read from the opencode repo's docs source: opencode.ai is not reachable here): description always at the root, conditional below; no description, no load.                                                 |
| Nested `.cursor/rules/`    | igniter-js, packmind  | Left out: Cursor's rules page names `.cursor/rules` only.                                                                                                                                                                                           |
| `.gitlab/duo/skills/`      | packmind              | Left out: GitLab's Agent Skills page names `skills/<skill-name>/` and `.agents/skills/<skill-name>/` only. (packmind's `.gitlab/duo/chat-rules.md` files are GitLab Duo custom rules, a documented format outside this ticket's list: a follow-up.) |
| `.cursor/commands/`        | trigger.dev, mastra   | Left out: Cursor's docs name only `~/.cursor/commands/` in the home folder.                                                                                                                                                                         |
| Nested `.claude/commands/` | packmind              | Left out: Claude Code documents nested `.claude/skills/`, not nested command folders.                                                                                                                                                               |

### What changed on the 15 repos

Built bin, `--format json`, CD-44 branch before and after (`13c43a0` and this branch). The other twelve repos' reports are identical.

| Repo        | Agent files   | Added                                                                                          | Always-loaded    | Conditional       | On demand           | Dead      | Score   | Findings              |
| ----------- | ------------- | ---------------------------------------------------------------------------------------------- | ---------------- | ----------------- | ------------------- | --------- | ------- | --------------------- |
| packmind    | 406 → **599** | 3 `.claude/agents`, 89 `.github/skills`, 85 `.opencode/skills`, 16 `packages/.opencode/skills` | ~9,286 → ~13,123 | ~39,053 → ~39,329 | ~417,046 → ~660,547 | 312 → 624 | 97 → 95 | 418 → 615 (+209, −12) |
| trigger.dev | 41 → **44**   | 3 `.claude/agents`                                                                             | ~4,626 → ~4,690  | ~20,327           | ~29,054 → ~29,639   | 0         | 100     | 5                     |
| cadt        | 5 → **6**     | 1 `.cursor/agents`                                                                             | ~599 → ~617      | 0                 | ~4,042 → ~4,253     | 0         | 100     | 0                     |

- **Where packmind's +3,837 always-loaded tokens come from:** subagent descriptions 231, Copilot skill descriptions 2,018, OpenCode skill descriptions 1,588 (plus 276 conditional for `packages/.opencode/skills`). Each tool's copy of a skill's description is paid by that tool's sessions, so none of it is dead.
- **New findings (209), all true positives.** Each is a finding in a `.github/skills` or `.opencode/skills` file that is a byte-identical copy of a `.claude/skills` (192), `packages/.claude/skills` (16) or `.agents/skills` (1) file with the same finding already labelled true positive: 164 whole-copy duplicates and 45 stale paths (for example `packages/amplitude/...`, `.github/workflows/weekly-doc-review.yml`, `../references/create-standard-procedure.md`, all checked missing in the checkout). Each verdict in `verdicts.json` names its twin. The dead tokens double because the stale path in `amplitude-listener-events-adoption`'s description is now in four always-loaded copies, not two.
- **Findings no longer reported (12): recall, not precision.** Four section duplicates kept in the three older skill folders (`commit-release.sh`, `commit-next-cycle.sh`, `fetch-versions.md`, `select-package.md` in `packmind-onboard/packmind-versions/0.16.0/`) are now in five copies. With two more copies of every sentence their words are more likely to pass the 16-sentence posting cap (spec §7, Scale), which is how the candidate index misses a pair; the check only loses recall this way, never precision. Their verdicts stay in `verdicts.json`.
- **No false positive**, so no fix. The `.claude/agents` and `.cursor/agents` files were read by hand: every one has a `name` and a `description`.
- **Speed** (median of 5, same session): packmind 1,131 → 1,458 ms (it audits 193 more files), trigger.dev 618 → 603 ms, cadt 127 → 124 ms.
- **Review round 1** (Copilot skills require a `description`; OpenCode flat `skills/<id>.md` files, grouping folders and hidden entries; a blank `description` read as missing by the dead-token measure too): the `--format json` report is byte-identical before and after on all 15 repos, so the numbers above and `verdicts.json` stand. None of them has a Markdown file directly in `.opencode/skills/`, a `SKILL.md` in a grouping folder, a hidden entry there, or a `.github/skills/*/SKILL.md` without a `description:` line.
- **Review round 2** (OpenCode also skips `venv`, `.venv` and `__pycache__`; a `SKILL.md` directly in `.opencode/skills/` makes the source one skill; of two skills in one source with the same path-derived ID only the one whose path sorts last is listed, all from anomalyco/opencode@8d3fd1b's code): the `--format json` report is byte-identical before and after on all 15 repos, so the numbers above and `verdicts.json` stand. No `.opencode/skills/` there holds a `SKILL.md` at its root, one of those folders, or two skills with the same ID.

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
