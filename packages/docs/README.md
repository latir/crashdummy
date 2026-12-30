<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/latir/crashdummy/main/assets/crashdummy-docs-mark-dark.svg">
    <img src="https://raw.githubusercontent.com/latir/crashdummy/main/assets/crashdummy-docs-mark.svg" alt="crashdummy docs logo: a crash test dummy holding a page with one line struck out" width="160">
  </picture>
</p>

# @crashdummy/docs

**Finds the stale, duplicated and costly text in your agent instruction files.**

crashdummy docs audits the files coding agents read: `AGENTS.md`, `CLAUDE.md`, Claude rules, skills and commands, Cursor rules and skills, Windsurf rules, and Copilot instructions. It reports references that no longer exist (paths, `package.json` scripts, code symbols), rules repeated across files, and what each file costs in context. It sums this up as a score out of 100.

It only reports. It never edits or deletes anything.

## Why

- **Every always-loaded line is paid for in every agent session.** A root `AGENTS.md` or `CLAUDE.md` goes into the context of every session, whether the task needs it or not. crashdummy docs shows how many tokens that is.
- **Stale instructions mislead agents.** A path that moved or a script that was renamed sends the agent looking for something that is gone.
- **Duplicates cost twice and drift.** The same rule in two files is paid for twice, and sooner or later the copies disagree.
- **One number to track.** The score is the share of always-loaded text that is still live. Watch it next to the always-loaded token count.
- **Deterministic and offline.** No network, no LLM. The same files give the same report. It takes under 100 ms on a normal repo ([benchmarks](#benchmarks)).

## Install

Once released, run it with npx (Node 20+), no install needed:

```bash
npx @crashdummy/docs            # audits the current directory
npx @crashdummy/docs path/to/repo --format agent
```

Or add it to a project:

```bash
npm install --save-dev @crashdummy/docs
npx crashdummy-docs
```

The command is `crashdummy-docs`. The unscoped package name `crashdummy-docs` will point to `@crashdummy/docs`.

To run it from a clone of this repo (pnpm):

```bash
pnpm install && pnpm build
node packages/docs/dist/cli.js /path/to/your/repo
```

## Quick start

```
crashdummy-docs [path] [--format pretty|agent|json] [--verbose] [--help] [--version]
```

- `path` defaults to the current directory: the **report root**. Every path in the report is relative to it, with forward slashes.
- `--verbose` adds every agent file to the `pretty` output, grouped by when it loads, with its tokens and size.
- Exit code 0 whenever a report prints, with or without findings; 3 on a tool error (unknown flag or format, path is not a directory). There is no failing exit for findings.
- Token counts are estimates, shown as a range (`~74-100`) because AI models split the same text differently. See [Token counts](#token-counts).

Here is a real run on the `stale` test fixture ([`test/fixtures/stale`](test/fixtures/stale/README.md)). Its `AGENTS.md`:

```markdown
# Stale fixture

Run `pnpm test` before every commit.
Run `pnpm lint` to check style.
Config loading lives in `src/index.ts`.
The old loader is in `src/loader.ts`.
Call `parseConfig` to read the config.
Call `loadConfig` for the legacy path.
See [the architecture notes](docs/architecture.md).
```

There is no `lint` script, no `src/loader.ts`, and `loadConfig` was renamed to `parseConfig`. The default `pretty` output:

```
crashdummy-docs: ~79-107 always-loaded tokens, score 63/100 (2 agent-facing files in .)

  always loaded  ~79-107 tokens
  conditional    ~0 tokens
  on demand      ~13-18 tokens
  dead           ~29-39 tokens
  findings       3
  score          63/100

Findings

AGENTS.md
  4  stale/missing-script  pnpm lint: "lint" is not a script in package.json.  ~9-12 dead tokens
  6  stale/missing-path    src/loader.ts does not exist relative to AGENTS.md or to the report root.  ~10-14 dead tokens
  8  stale/missing-symbol  `loadConfig` is not in the JS/TS code; did you mean `parseConfig` (exported by `src/index.ts`)?  ~10-14 dead tokens

Token counts are estimates (~): the range covers different AI models.
Run with --verbose for tokens per file.
```

With `--verbose`, the same output also lists every file before the findings:

```
Always loaded
  ~79-107 tokens  294 B  AGENTS.md

On demand
  ~13-18 tokens    60 B  docs/architecture.md
```

The same run with `--format agent`, written for a coding agent to act on:

```
crashdummy-docs (token counts are estimates): ~79-107 always-loaded tokens, score 63/100; ~0 conditional, ~13-18 on demand, ~29-39 dead; 2 files, 3 findings.
Fix or remove `src/loader.ts` at AGENTS.md:6 (~10-14 dead tokens): src/loader.ts does not exist relative to AGENTS.md or to the report root.
Fix or remove `loadConfig` at AGENTS.md:8 (~10-14 dead tokens): `loadConfig` is not in the JS/TS code; did you mean `parseConfig` (exported by `src/index.ts`)?
Fix or remove `pnpm lint` at AGENTS.md:4 (~9-12 dead tokens): pnpm lint: "lint" is not a script in package.json.
```

## Where to use it

**In a terminal.** Run it in a repo before you edit its agent files, and again after. The `pretty` format shows the totals and the findings; add `--verbose` to list every agent file by how it is loaded.

**From a coding agent.** `--format agent` prints at most 25 plain lines, most costly finding first, each phrased as a fix. Tell the agent when to run it, for example in `AGENTS.md` or `CLAUDE.md`:

```markdown
After you change AGENTS.md, CLAUDE.md or any file under .claude/, .cursor/ or .github/instructions/,
run `npx @crashdummy/docs --format agent` and fix what it reports.
```

You can also run the same command from an agent hook after file edits. The report never changes a file, so it is safe to run at any time.

**In CI.** Save `--format json` as a build artifact to track the score and the always-loaded tokens over time. The json output is byte-identical for the same input, so two reports diff cleanly.

```yaml
- run: npx @crashdummy/docs --format json > crashdummy-docs.json
- uses: actions/upload-artifact@v4
  with:
    name: crashdummy-docs
    path: crashdummy-docs.json
```

There is no failing exit code yet. The command exits 0 whenever a report prints, findings or not, so it never turns CI red on its own ([ADR 0001](../../docs/crashdummy-docs/adr/0001-report-only.md)). An opt-in threshold may come later, once precision is proven on more repos.

## Benchmarks

All numbers below come from [dogfood-results.md](../../docs/crashdummy-docs/dogfood-results.md), which records how each was measured.

### Speed

Median of 11 runs of the built bin, Node startup included:

| Target                     | Time      |
| -------------------------- | --------- |
| A repo with 10 agent files | **76 ms** |
| This repo                  | **76 ms** |

The budget is 300 ms on these two cases. CI runs the bench and fails at 300 ms.

Large monorepos are a known limit. Walking the tree and reading every JS/TS file once take most of the time:

| Repo              | JS/TS files | Time     |
| ----------------- | ----------- | -------- |
| typescript-sdk    | 802         | 130 ms   |
| sentry-javascript | 9,946       | 580 ms   |
| ai                | 8,549       | 514 ms   |
| trigger.dev       | 7,223       | 563 ms   |
| twenty            | 43,706      | 1,118 ms |
| mastra            | 23,301      | 1,922 ms |

The 300 ms budget does not cover repos of this size yet.

To reproduce: `pnpm build && node bench/docs.mjs [path ...]` from the repo root, with the [dogfood checkouts](../../docs/crashdummy-docs/dogfood-results.md#precision-test-and-how-to-re-run) as extra paths. Extra paths are timed without the budget. Times depend on the machine: these were measured on a 4-core machine, and the same bench on a busier one gave 118 ms and 102 ms for the two budget cases.

### Precision

crashdummy docs was run on this repo and 14 open-source repos with agent files, in two rounds. Every finding got a manual verdict.

The first round was vercel/ai, getsentry/sentry-javascript, modelcontextprotocol/typescript-sdk, triggerdotdev/trigger.dev, twentyhq/twenty and mastra-ai/mastra: 84 of 84 findings were true positives.

The second round added eight repos picked for formats the first lacked (nested AGENTS.md, GEMINI.md, Cursor skills, Claude commands, Windsurf rules, `.cursorrules`): PackmindHub/packmind, felipebarcelospro/igniter-js, Chia-Network/cadt, livestorejs/livestore, icflorescu/mantine-datatable, bamlab/flashlight, seontechnologies/playwright-utils and niklasramo/dragdoll. Their first run, before any fix:

| Rule                   | Findings  | True positives |
| ---------------------- | --------- | -------------- |
| `stale/missing-path`   | 117       | 82             |
| `stale/missing-script` | 1         | 1              |
| `stale/missing-symbol` | 7         | 0              |
| `duplicate/section`    | 2,059     | 2,059          |
| **All**                | **2,184** | **2,142**      |

The 42 false positives were paths and names the text itself says to create, says may not exist, or gives as examples ("(or create it)", "(if it exists)", "e.g. `RuleService`"), and two directories ignored by a directory-only `.gitignore` pattern. All are fixed: across the 15 repos the report gave 2,266 findings, every one a true positive. Since a file copied whole (a skill kept in `.claude/skills`, `.cursor/skills` and `.agents/skills`) is reported once instead of once per section, that is 695 findings (600 duplicates), with the same scores and dead tokens. Discovering subagents and the Copilot and OpenCode skill folders adds 197 agent files and brings it to 892 findings (752 duplicates), every one a true positive. The verdicts are in [`test/dogfood/verdicts.json`](test/dogfood/verdicts.json), the fixed false positives included. `pnpm test:dogfood` re-runs the report on each pinned commit and fails if a finding labelled false positive comes back, or if a new finding has no verdict. CI runs it. The script and symbol checks have found only one and two true positives so far, so their precision on real repos is barely shown yet. Details are in the [dogfood results](../../docs/crashdummy-docs/dogfood-results.md).

## What it checks

Each rule finds something that makes an agent slower, wrong or more expensive. They are all warnings: the report tells you what to fix and never changes a file.

- **`stale/missing-path`**: a path in backticks or a markdown link that exists neither next to the file nor at the report root.

  _Why it matters:_ the agent trusts the path. It tries to open it, fails, then searches the repo for where the file went, spending tool calls and tokens on every task that touches it. Worse, it may create a new file at the old path or follow a rule written for code that no longer exists. Fixing the path makes the instruction work again; deleting it, if the thing is gone for good, frees the tokens.

- **`stale/missing-script`**: `npm run x`, `pnpm x`, `yarn x` or `bun run x` where `x` is not a script in the nearest `package.json`.

  _Why it matters:_ these are usually the commands the agent is told to run to build, test or lint. A renamed script makes that step fail. The agent then guesses another command, or skips the check and reports the work as done. Pointing at the real script keeps the agent's checks the same as yours.

- **`stale/missing-symbol`**: a code name in backticks that is nowhere in the JS/TS code and is a near miss of an export, or is named next to a file that does not have it.

  _Why it matters:_ an agent told to call `loadConfig` when the export is now `parseConfig` writes code that does not compile, or adds a second helper under the old name. A near miss usually means a rename the docs never caught up with, so the fix is one word.

- **`duplicate/section`**: a section that says the same thing as a section in another agent file, even when reworded. A file copied whole (the same skill in `.claude/skills` and `.cursor/skills`) is one finding per copy, not one per section.

  _Why it matters:_ when one tool loads both copies, every session pays for the text twice. And copies drift: once someone updates one and not the other, the agent gets two different rules and picks one. Keeping each rule in one place saves the tokens and leaves one version to maintain. The report counts a copy as wasted tokens only when the same tool loads both. It advises deleting a whole copied file only when every tool that loads it already reads each of its sections elsewhere; otherwise it says to keep one copy and symlink or reference it.

Precision comes before recall. When a reference might be valid, it is not reported. The exact rules are in [spec §6–7](../../docs/crashdummy-docs/spec.md#6-staleness-cd-30-cd-31).

## How files are classified

Each agent file gets one load type ([ADR 0002](../../docs/crashdummy-docs/adr/0002-load-types.md)):

- **always:** in the context of every session. A root `AGENTS.md`, `CLAUDE.md` or `GEMINI.md`, `.github/copilot-instructions.md`, Claude rules without `paths`, Cursor rules with `alwaysApply: true`, Copilot instructions whose `applyTo` matches every file (`**` or `**/*`), the descriptions of root skills (`.claude/skills/`, `.cursor/skills/`, `.agents/skills/`, `.github/skills/`, `.opencode/skills/`) and Claude commands (`.claude/commands/`), unless the skill sets `disable-model-invocation: true`, and the descriptions of subagents (`.claude/agents/`, `.cursor/agents/`).
- **conditional:** loaded when the agent works on matching paths. A nested `AGENTS.md`, `CLAUDE.md` or `.claude/rules/`, rules with `paths`, `globs` or `applyTo`, and the descriptions of nested skills and nested `.claude/agents/` subagents. The exception is an `applyTo` of `**` or `**/*`: it matches every file, so that file is always loaded.
- **on demand:** loaded only when opened. Skill bodies, subagent prompts (the body of a `.claude/agents/` or `.cursor/agents/` file, loaded only when that subagent runs), skills with `disable-model-invocation: true` (description included), files reached by a relative markdown link or a Cursor `mdc:` link, Cursor rules with only a `description`.

The rules live in a harness registry: one data entry per agent tool and file format ([spec §3](../../docs/crashdummy-docs/spec.md#3-discovery-and-the-harness-registry-cd-28)). When two tools read the same file differently, the most expensive load wins. `@path` imports in `CLAUDE.md` and `GEMINI.md` are followed and get the importer's load.

In Cursor rules, an `mdc:` link such as `[repo.md](mdc:ai/references/repo.md)` points at a repo path from the report root. A linked `.md` file is counted, and every target is checked for `stale/missing-path`.

Symlinks are followed when their real path stays inside the report root, so a `.claude/skills` folder that links to `skills/` or `.agents/skills/` is counted. A link out of the root, or one that would loop, is not followed. Relative links in a file behind a symlinked folder resolve from its real path. A file reached through several paths (`CLAUDE.md` → `AGENTS.md`) is listed under each path but counted once in the totals.

A file counts only when a tool's docs say it reads it. A `.claude/agents/` file without a `name` or a `description` is not a subagent (Claude Code treats it as documentation or skips it), and an OpenCode or Copilot skill without a `description` is never listed (both docs require one), so nothing of it is always loaded. OpenCode skills are folders with a `SKILL.md`, also inside grouping folders, or Markdown files directly in `.opencode/skills/`; hidden files and folders, `node_modules`, `venv` and `__pycache__` there are skipped. A `SKILL.md` directly in `.opencode/skills/` makes that folder one skill, and of two skills there with the same ID (`release.md`, `teams/release/SKILL.md`) only the one whose path sorts last is counted as listed, as in OpenCode's code.

Only always-loaded text moves the score. Conditional and on-demand tokens are reported next to it.

## Limitations

- **Windsurf rules and `.cursorrules` are provisional.** Their loading rules are modelled from frontmatter seen in real repos, not confirmed against their docs. Files they match carry `provisional: true`. Cursor's `.cursor/rules` files follow [Cursor's rules docs](https://docs.grok.com/build/agents-window/rules), including the on-demand load of files a rule links with `mdc:`: Cursor does not inline them, the agent reads them when it needs them.
- **Some agent folders are not read** because no doc says a tool loads them: `.cursor/rules/` folders below the repo root, `.gitlab/duo/skills/`, project `.cursor/commands/`, `.claude/commands/` folders below the root, and `.cursor/agents/` subfolders. Tools that read another tool's folder (Cursor and Copilot reading `.claude/skills/` or `.claude/agents/`) are not modelled: the files are counted, under the tool that owns the folder.
- **Token counts are estimates,** not a real tokenizer's count. See [Token counts](#token-counts).
- **Large monorepos are slow** (see [Speed](#speed)).

The full contract is [the spec](../../docs/crashdummy-docs/spec.md).

## Score

```
score = round(100 × (alwaysLoadedTokens − deadTokens) / alwaysLoadedTokens)
```

An integer from 0 to 100, or `null` when nothing is always loaded. Dead tokens are the lines of stale findings and of always-loaded duplicate copies that an agent tool already loads earlier, merged per file so overlapping text counts once. Conditional and on-demand tokens are reported next to the score but do not move it. Read the score together with `alwaysLoadedTokens`: the score is a ratio, so it does not show growth.

## Token counts

No single number fits every AI model, so each count is a range.

- **Low end:** the [tokenx](https://github.com/johannschopplich/tokenx) estimate, which is calibrated on the tokenizer of OpenAI's GPT models. It works offline, from rules about words, digits and punctuation.
- **High end:** the low end × 1.35, for the most token-hungry models checked, current Claude models.

On 90 real agent files (mostly skills), the low end was within 13% of the GPT tokenizer's count for every file, and about 5% off on average. The high end is less certain: it combines a measurement against an unofficial tokenizer for older Claude models with [Anthropic's statement](https://platform.claude.com/docs/en/build-with-claude/token-counting) that Claude 4.7 and later use about 30% more tokens. Gemini and other models have not been checked. Text in some scripts (Arabic, Hebrew, Hindi, Thai) and long random strings such as hashes are undercounted.

The score uses the low end throughout. It is a ratio, so the high end would give the same score, apart from rounding.

## Formats

- **pretty** (default): the always-loaded total and the score first, then the totals, then the findings grouped by file. `--verbose` lists the files by load type before the findings. Colour only on a terminal without `NO_COLOR`.
- **agent:** plain text for a coding agent, at most 25 lines: a summary line, then one line per finding, most dead tokens first, phrased as a fix. Findings inside a duplicate section the agent is told to remove are left out; the removal line says how many it also fixes.

A finding's dead tokens are those of its own lines. Findings that share lines (two references on one line, a stale line inside a dead duplicate section) each show the same tokens, labelled "shared with N other findings": they are not additive. The dead total counts every line once.

- **json:** the report below.

## JSON schema (version 1)

`--format json` prints one `DocsReport`. Two runs on the same input print byte-identical output: keys come in the order below, `files` are sorted by `path`, `findings` by `file`, then `line` (a finding without a line first), then `rule`. Optional keys are left out, never `null`. `version` changes on any breaking change to this shape once the package is published.

```ts
interface DocsReport {
  version: 1;
  root: string; // the path as given on the command line
  files: AgentFile[]; // sorted by path
  findings: Finding[]; // sorted by file, line, rule
  score: number | null; // integer 0..100; null when alwaysLoadedTokens is 0
  tokenHighFactor: number; // every token number is the low end of a range; times this, rounded, is the high end
  totals: {
    alwaysLoadedTokens: number; // paid every session; includes always-loaded skill descriptions
    conditionalTokens: number; // loaded for matching paths; includes conditional skill descriptions
    onDemandTokens: number; // loaded when opened; includes skill bodies
    deadTokens: number; // sum of per-file dead tokens; never more than alwaysLoadedTokens
  };
}

interface AgentFile {
  path: string; // relative to the report root
  harnesses: string[]; // registry entry ids that matched, sorted
  load: 'always' | 'conditional' | 'on-demand'; // the most expensive across harnesses
  bytes: number; // size on disk
  tokens: number; // low-end estimate of the whole file
  descriptionTokens?: number; // skills only: estimate of the frontmatter description
  descriptionLoad?: 'always' | 'conditional'; // skills only; absent when never loaded
  provisional?: true; // the loading rule that matched is not yet verified
}

interface Finding {
  rule: string; // 'stale/missing-path' | 'stale/missing-script' | 'stale/missing-symbol' | 'duplicate/section'
  severity: 'info' | 'warn' | 'error';
  file: string; // relative to the report root
  line?: number; // 1-based
  endLine?: number; // last line (inclusive) when the finding spans several: duplicates
  message: string;
  ref?: string; // the reference text, e.g. 'src/loader.ts'
  related?: { file: string; line: number }; // duplicates: the other copy
  deadTokens?: number; // dead tokens of this finding's own lines; findings may overlap, so do not sum them
  deadLines?: [number, number][]; // with dead tokens, when its dead text is not its whole line..endLine span: a whole copied file's dead sections
  removable?: true; // a whole copied file every tool that loads it already reads elsewhere, section by section: safe to delete
}
```

Every token number is an estimate, and the low end of its range: multiply by `tokenHighFactor` and round for the high end. Sum `totals.deadTokens`, not the findings' `deadTokens`: overlapping findings count once per file only in the total.
