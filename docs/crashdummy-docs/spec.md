# Spec: crashdummy docs v0

- **Status:** proposed
- **Intent:** [intent.md](intent.md)
- **Vocabulary:** [CONTEXT.md](CONTEXT.md). Terms in bold there are used exactly here.
- **Decisions:** [adr/](adr/)

This spec covers v0: Linear CD-28 to CD-34, plus CD-26 as far as CD-31 needs it. Usage (CD-23) and recommendations are out of scope.

## 1. CLI contract

```
crashdummy-docs [path] [--format pretty|agent|json] [--help] [--version]
```

- **Names (CD-25).** The command is `crashdummy-docs`; the npm package is `@crashdummy/docs`. The unscoped name `crashdummy-docs` is to be published as a placeholder that later wraps `@crashdummy/docs`. The package is public; Changesets publishes it from the Release workflow once the maintainer merges the Version PR (CD-40, [release.md](release.md)).
- `path` defaults to the current directory. It is the **report root**: every path in the report is relative to it, with forward slashes.
- **Exit codes:** 0 whenever a report is printed, with or without findings. 3 on a tool error (unknown flag or format, path is not a directory, unreadable file that stops the run). There is no failing exit for findings in v0 ([ADR 0001](adr/0001-report-only.md)).
- **No configuration in v0.** The harness registry is data in the package. If config arrives later it is plain JSON (`"crashdummyDocs"` in `package.json` or `.crashdummy/docs.json`).

## 2. Report model

The json format prints this object. It is the contract every ticket adds to, in `packages/docs/src/report.ts`.

```ts
type LoadType = 'always' | 'conditional' | 'on-demand';

interface AgentFile {
  path: string; // relative to the report root
  harnesses: string[]; // registry entry ids that matched, sorted
  load: LoadType; // most expensive across harnesses (§4)
  bytes: number;
  tokens: number; // estimate (§5)
  descriptionTokens?: number; // skills only: tokens of the frontmatter description
  descriptionLoad?: 'always' | 'conditional'; // skills only; absent when the description is never loaded
  provisional?: true; // loading rule not yet verified (§3)
}

interface Finding {
  rule: string; // e.g. 'stale/missing-path'
  severity: 'info' | 'warn' | 'error';
  file: string;
  line?: number; // 1-based
  endLine?: number; // last line (inclusive) when the finding spans several: a duplicate section
  message: string;
  ref?: string; // the reference text, e.g. 'src/loader.ts'
  related?: { file: string; line: number }; // the other copy, for duplicates
  deadTokens?: number; // dead tokens of this finding's own text alone (§8); may overlap others
  deadLines?: [number, number][]; // with deadTokens > 0, when the dead text is not [line, endLine]: a whole copied file's dead sections (§7)
  removable?: true; // a whole copied file whose every compared section is dead for every tool that loads it (§7)
}

interface DocsReport {
  version: 1;
  root: string;
  files: AgentFile[]; // sorted by path
  findings: Finding[]; // sorted by file, line, rule
  score: number | null; // §8
  totals: {
    alwaysLoadedTokens: number; // includes skill descriptions whose descriptionLoad is 'always'
    conditionalTokens: number; // includes conditional skill descriptions
    onDemandTokens: number; // includes skill bodies
    deadTokens: number; // sum of per-file dead tokens (§8), never more than alwaysLoadedTokens
  };
}
```

The CD-24 scaffold has `load: 'always' | 'on-demand'`, a `harness` string and no `conditionalTokens`/`deadTokens`. CD-28 and CD-29 change it to the shape above. `version` stays `1` until the first publish; after that, any breaking change bumps it.

## 3. Discovery and the harness registry (CD-28)

Discovery walks the report root and matches paths against the **harness registry**: one data entry per format, each with path globs and a load rule. Adding a harness is adding an entry.

### Registry v0

| Entry id               | Paths                                                               | Load rule                                                                                                                                                                                                                                                                                                                                                                  | Verified                                                              |
| ---------------------- | ------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `agents-md`            | `AGENTS.md`, any depth                                              | Root: always. Nested: conditional (its subtree).                                                                                                                                                                                                                                                                                                                           | Yes (agents.md, Copilot, Claude Code docs)                            |
| `claude-md`            | `CLAUDE.md`, `.claude/CLAUDE.md`, any depth                         | Root: always. Nested: conditional.                                                                                                                                                                                                                                                                                                                                         | Yes (Claude Code memory docs)                                         |
| `claude-rules`         | `.claude/rules/**/*.md`, any depth                                  | Root: no `paths` frontmatter: always; with `paths`: conditional. Below the root (`apps/api/.claude/rules/`): conditional (CD-41).                                                                                                                                                                                                                                          | Yes                                                                   |
| `claude-skills`        | `**/.claude/skills/*/SKILL.md` (any depth) and files in that folder | `SKILL.md` description: `descriptionLoad: always` for `.claude/skills` at the report root, `conditional` for a `.claude/skills` directory below it (for example `packages/api/.claude/skills/`), absent with `disable-model-invocation: true`. No `description`: the body's first paragraph (Claude Code's fallback). Body and other files: on-demand (the file's `load`). | Yes (Claude Code skills docs)                                         |
| `claude-commands`      | `.claude/commands/**/*.md` (root only)                              | A one-file skill (CD-41): the file is on-demand; its `description` (else the body's first paragraph) is always loaded, absent with `disable-model-invocation: true`. Nested `.claude/commands` folders are not documented and not discovered.                                                                                                                              | Yes (Claude Code skills docs: commands "merged into skills")          |
| `gemini-md`            | `GEMINI.md`, any depth                                              | Root: always. Nested: conditional.                                                                                                                                                                                                                                                                                                                                         | Partly: Gemini docs disagree on when nested files load (see Concerns) |
| `copilot`              | `.github/copilot-instructions.md`                                   | Always.                                                                                                                                                                                                                                                                                                                                                                    | Yes (GitHub docs)                                                     |
| `copilot-instructions` | `.github/instructions/**/*.instructions.md`                         | `applyTo` of `**` or `**/*`: always. Other `applyTo`: conditional. No `applyTo`: on-demand (attached by hand).                                                                                                                                                                                                                                                             | Yes                                                                   |
| `cursor-legacy`        | `.cursorrules`                                                      | Always. `mdc:` links as in `cursor-rules`.                                                                                                                                                                                                                                                                                                                                 | **Provisional**                                                       | **Provisional**: the Cursor rules page does not mention `.cursorrules` |
| `cursor-rules`         | `.cursor/rules/**/*.mdc`                                            | `alwaysApply: true`: always. An `alwaysApply` that cannot be read as a boolean: always, and the file is provisional. `globs` set: conditional. Only `description`, or nothing: on-demand. `mdc:` link targets: on-demand (Followed references).                                                                                                                            | **Provisional**                                                       | Yes (Cursor rules docs, CD-37)                                         |
| `cursor-skills`        | `**/.cursor/skills/*/**`, `**/.agents/skills/*/**`                  | As `claude-skills` (CD-41): descriptions always for a skill folder at the report root, conditional below it, absent with `disable-model-invocation: true`; every file on-demand. Category folders (`.cursor/skills/shipping/land-it/SKILL.md`) and `paths` frontmatter are not read: a category's skills are missed, a `paths` skill overstated.                           | Yes (Cursor skills docs, CD-41)                                       |
| `windsurf-legacy`      | `.windsurfrules`                                                    | Always.                                                                                                                                                                                                                                                                                                                                                                    | **Provisional**                                                       |
| `windsurf-rules`       | `.windsurf/rules/*.md`                                              | `trigger: always_on`: always. `glob`: conditional. `model_decision` or `manual`: on-demand. No or unknown `trigger`: always (never understate).                                                                                                                                                                                                                            | **Provisional**                                                       |

Each entry also names its **agent tool** (`tool`, §7): `agents-md` (the AGENTS.md readers), `claude-code` (`claude-md`, `claude-rules`, `claude-skills`, `claude-commands`), `gemini-cli`, `copilot` (both Copilot entries), `cursor` (`cursor-legacy`, `cursor-rules`, `cursor-skills`), `windsurf` (both). Other tools that also read AGENTS.md are not assumed.

`CLAUDE.local.md` is not discovered: it is personal and usually gitignored.

Frontmatter booleans also accept quoted `"true"`/`"false"` in any case, so a load is never understated.

Provisional entries set `provisional: true` on the files they match. Their docs could not be read from this environment (the Cursor and Windsurf docs now redirect to other sites). CD-34 could not confirm them either: cursor.com, docs.cursor.com and docs.windsurf.com were not reachable from its environment, so the entries stay provisional (see [dogfood-results.md](dogfood-results.md#registry)). CD-37 read Cursor's rules page on 2026-12-18: <https://cursor.com/docs/context/rules> (formerly `docs.cursor.com/context/rules`) answers with a 308 redirect to <https://docs.grok.com/build/agents-window/rules>, now a "Grok Build" docs site, which is the entries' `source`. Its table gives exactly the `cursor-rules` load rule: `alwaysApply: true` "Always included. Globs and description are ignored."; `false` with globs "Auto-attached when a matching file is in context."; a description and no globs "Agent reads the description and pulls the rule in when relevant."; neither "Included only when you @-mention the rule in chat." So `cursor-rules` is verified and no longer provisional (a file whose `alwaysApply` cannot be read still is). The page does not mention `.cursorrules`, so `cursor-legacy` stays provisional, as do the Windsurf entries.

CD-41 read Cursor's skills page on 2026-12-22 (<https://cursor.com/docs/context/skills>, served from <https://docs.grok.com/build/agents-window/skills>): project skills live in `.agents/skills/` and `.cursor/skills/`, "A .cursor/skills/ (or .agents/skills/) folder anywhere inside your repository is picked up", and "Skills in nested project directories are automatically scoped to files inside that directory". The agent "is presented with available skills and decides when they are relevant", so a root skill's description is always loaded and a nested one's conditional, as for Claude skills. The same page says Cursor also loads `.claude/skills/`; that compatibility read is not modelled (it would only add the `cursor` tool to Claude skills). Claude Code's memory page says "A subdirectory's .claude/rules/ files load on demand, like that subdirectory's CLAUDE.md", so a nested `.claude/rules` is conditional, and its skills page says "Custom commands have been merged into skills" and "Claude can invoke them", so a root `.claude/commands/` file is a one-file skill. These three formats were missed on the CD-41 dogfood repos (cadt, packmind, livestore).

### Followed references

- **`@path` imports** (CLAUDE.md, GEMINI.md): the imported file is an agent file with the **same load type as the importer**. Imports are followed up to 4 levels deep, through any text file whatever its extension, and ignored inside code spans (including spans across line breaks) and fences. Imports cost the same context as inline text.
  - Rule: build the import graph first. Each registry match whose entry follows imports is a **seed**. Walk breadth-first from each seed with the seed's own registry load, depth counted from that seed (at most 4). A reached file's load is the most expensive across the seeds that reach it; its `harnesses` are theirs (union); it is `provisional` if any of them is. A registry match keeps its own registry load as a floor. The result does not depend on path order or directory names.
- **Relative markdown links** to `.md` files: the target is an agent file, **on-demand**, followed one level only. It takes the linking file's harness ids and `provisional` flag as they were before links. Links out of the report root are not followed.
- **Cursor `mdc:` links** (CD-37). In a file a Cursor entry matches by path (`.cursor/rules/**/*.mdc`, `.cursorrules`; the registry's `mdcLinks` flag), a link destination `mdc:<path>` is a repo path read from the **report root**, not from the rule's directory: `[repo.md](mdc:ai/references/repo.md)` is `ai/references/repo.md`. The `#anchor` and `?query` are dropped and the path is percent-decoded; an empty or absolute path, or one that leaves the root, is not followed. An `.md` target is an agent file exactly as a relative markdown link's: **on-demand**, one level, the linking file's harness ids and `provisional` flag (set only from `.cursorrules` or a rule whose `alwaysApply` cannot be read). Other targets (`mdc:src/env.ts`) are only checked (§6). In any other file, a file linked from a rule included, `mdc:` is a URL scheme as before.
  - Load type: documented. The rules page (source above) does not name `mdc:`, but says under "Referencing files from a rule": "A file mention like @migration-template.sql tells Agent where to look, and Agent reads the file with its tools when it needs the content. The file's contents are not inlined into the prompt, and this is the same in the editor, the Grok Build TUI, and Cloud Agents. Put anything that must always be in context directly in the rule body." Its FAQ repeats it: "Agent reads it with its tools when the rule applies and it needs the content. The file is not inlined into the prompt". An `mdc:` link is such a file reference, so its target is on-demand.
- **From the real path.** A file reached through a symlinked directory resolves relative imports and links from its real path, as the file system does: `../../docs/x.md` in a skill whose real folder is `skills/lint/` is `docs/x.md`, and a reference whose real-path resolution leaves the root is not followed, even when the path next to the link would reach a file. The path written next to the link is used only when it reaches the same real file (`references/a.md` inside the linked skill), so a skill's own files keep their skill path.

### What discovery skips

- Always: `.git`, `node_modules`, `dist`, `build`, `coverage`, any `fixtures/` directory, and files ending in `.fixture`. Inside `.agents/`, `.claude/`, `.cursor/`, `.github/` and `.windsurf/` (any depth) only `.git` and `node_modules` are skipped, so a skill named `build` is found.
- Symlinks whose real path is outside the report root are not followed (files or directories).
- **Symlinked directories** (CD-36) are followed when their real path is inside the report root, so a `.claude/skills` that links to `skills/` or `.agents/skills/` is found. Files reached through one keep the path through the link (`.claude/skills/x/SKILL.md`), which is the path harnesses match. A symlinked directory is not followed when:
  - its real path is the directory being walked or holds it, or holds a directory a followed link was entered from (a loop: `a/up → ..`, `a/to-b → b` with `b/to-a → a`);
  - its real path is inside `.git` or `node_modules`, or its own name is skipped as a directory's would be (above);
  - git ignores the link or its real path.
- When `git` is on the path and the root is inside a repository: files git reports as ignored (`git ls-files --others --ignored --exclude-standard --directory`). Shell out to the `git` binary; no git library. git lists a symlink as one entry (without a trailing `/`, even when it points to a directory), never its target's contents. So a link is skipped when git lists it, and what lies behind a followed link is looked up by its real path. `git check-ignore` refuses a path beyond a symlink, so the stale checks (§6) ask it by real path too.
- **Each real file counts once** in the totals (§5), however many paths reach it (two links to one skill folder, `CLAUDE.md` → `AGENTS.md`): see [Aliases](#5-inventory-and-tokens-cd-29). The inventory still lists every path.
- Without git, the built-in list alone. The result must not depend on whether git is installed, except for gitignored files.

### Supported Markdown and YAML subset

crashdummy docs reads agent files with its own small readers, not full Markdown or YAML parsers ([ADR 0006](adr/0006-bounded-markdown-yaml-subset.md)). This section is the **supported subset**: exactly what they read. Anything else is unsupported.

**Unsupported input never crashes or aborts the run and never produces a finding by itself.** It degrades to unknown or absent: a frontmatter key that cannot be read is absent (the registry entry's rule for a missing key applies), and Markdown outside the subset is read as plain prose. One exception never understates cost: a cursor rule's `alwaysApply` that is written but cannot be read as a boolean (a value other than `true`/`false`, quoted or not, or YAML outside the subset) counts as `always`, and the file is provisional.

#### Frontmatter (YAML)

Read only in `.md`, `.mdc`, `.markdown`, `.cursorrules` and `.windsurfrules` files.

| Construct     | Supported as                                                                                                                                                                      |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Block         | `---` as the first line (after an optional BOM), closed by the next `---` or `...` line. LF or CRLF. Unclosed: no frontmatter.                                                    |
| Keys          | `key: value` at column 0, key matching `[A-Za-z_][\w-]*`. A repeated key: the last wins.                                                                                          |
| Plain scalar  | A trimmed string; indented continuation lines are folded in with single spaces. `true`/`True`/`TRUE` and `false` likewise are booleans; numbers, `null`, `yes`, `on` are strings. |
| Double-quoted | One line. Escapes `\"`, `\\`, `\/`, `\n`, `\t`; any other escape stays as written. Never a boolean.                                                                               |
| Single-quoted | One line. `''` is a quote. Never a boolean.                                                                                                                                       |
| Lists         | Inline `[a, "b", 'c']` (quoted items may hold `,` and `#`) or block `- item` lines, indented or at column 0. Items are strings. `[]` is an empty list.                            |
| Block scalars | `\|` and `>`, with optional `-` chomping. `+` is accepted but clips like the default; trailing blank lines are not kept. Indentation is the least-indented line.                  |
| Comments      | `#` at line start or after whitespace, outside quotes. Comment-only lines between a key and its block list. Inside block scalars `#` is text.                                     |
| Empty value   | `key:` with nothing after it: the empty string.                                                                                                                                   |

Load rules that test for true (`alwaysApply`, `disable-model-invocation`) also accept a quoted `"true"` in any case; the reader itself keeps it a string.

| Unsupported                                                        | Result                                                 |
| ------------------------------------------------------------------ | ------------------------------------------------------ |
| Nested maps (`key:` then indented `k: v` lines)                    | The key is absent; other keys are still read.          |
| Flow maps (`{a: b}`), anchors, aliases, tags (`&a`, `*a`, `!!str`) | Kept as part of a plain string, never interpreted.     |
| Quoted strings across lines                                        | The first line is kept as written, quote included.     |
| Quoted or complex keys (`"a b": x`, `? x`), indented keys          | The line is skipped.                                   |
| Block scalar indentation indicators (`\|2`)                        | Read as a plain scalar.                                |
| Lists of maps, nested lists                                        | Each item is kept as text.                             |
| Multiple documents, directives (`%YAML`)                           | Only the first block at the start of the file is read. |
| Other frontmatter formats (TOML `+++`)                             | No frontmatter.                                        |

#### Markdown (references)

Used to find `@path` imports and markdown links (above). Fences and code spans are masked first; whatever is left is prose, frontmatter included.

| Construct       | Supported as                                                                                                                                                                                                                                                                                                                                                 |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Fenced code     | 3 or more backticks or tildes, indented 0 to 3 spaces, any info string. Closes on the same character, at least as long, with only spaces after it. Unclosed: runs to the end of the file. Inside blockquotes (`>`, nested) too, where it also ends with its blockquote.                                                                                      |
| Code spans      | CommonMark: a backtick run closes at the next run of the same length; an unmatched run is literal. A backslash-escaped backtick does not open a span; inside a span backslashes are literal. A span may cross line breaks within a paragraph, never a blank line or a fence.                                                                                 |
| `@path` imports | `@` at line start or after whitespace, up to the next whitespace or `@`. With trailing `.,;:!?)]}>'"` the path is tried with and without it; the first existing file wins. `~` paths and paths outside the report root are not followed.                                                                                                                     |
| Inline links    | `[text](`, a destination, an optional title (`"…"`, `'…'`, `(…)`) and `)`, all on one line. The `]` needs a matching unescaped `[`; brackets nest in the text; a link cannot contain a link. Destination in `<…>` (spaces allowed) or bare with balanced parentheses; backslash escapes removed. Image links `![alt](x.md)` are followed like inline links.  |
| Reference links | Full `[text][label]`, collapsed `[text][]`, shortcut `[text]`, on one line. Labels match without case, inner whitespace collapsed. A bracket is escaped only by an odd number of backslashes: `\[` is not a link, `\\[` is. Definitions `[label]: dest "title"` on one line, also inside blockquotes; the first wins; `[^x]:` footnotes are not definitions. |
| Link targets    | Relative paths ending in `.md` (any case), `#anchor` and `?query` dropped, percent-decoded. URLs (`scheme:`), `/absolute` and `//host` targets are not followed.                                                                                                                                                                                             |

Unsupported, read as plain prose (references in them are seen):

- Indented code blocks (4 or more spaces), and fences indented 4 or more spaces (for example in nested list items).
- HTML blocks, inline HTML and HTML comments.
- Links, titles and definitions spread over more than one line.
- Autolinks (`<x.md>`) and bare paths: not links.
- Headings (ATX or setext), emphasis, lists, tables: no special meaning.

#### Review policy

A review finding about input outside this subset is declined with a link to this section, unless it shows a crash, a non-deterministic result, or a false positive on a file in the labelled dogfood set (§11). Adding a construct is a spec change first: this section, then the reader and its tests.

#### Performance

Every reader must be linear in input size. A super-linear reader is a bug, whatever the input. Two regression tests in `packages/docs/test/references.test.ts` guard this, each within 500 ms: code-span masking (10,000 code spans of two lengths) and link scanning (10,000 `](` without an opener, and 10,000 unclosed openers and destinations on one line). The stale checks (§6) are held to the same bound in `packages/docs/test/stale-paths-scripts.test.ts`: dead tokens of 5,000 findings in one file, and 10,000 code spans on one line.

## 4. Load types

Each agent file gets one load type: `always`, `conditional` or `on-demand` ([ADR 0002](adr/0002-load-types.md)).

- A file reached by a link (a relative markdown link, or a Cursor `mdc:` link) is on-demand (§3). For `mdc:` links Cursor's docs confirm it: a referenced file is not inlined into the prompt, the agent reads it with its tools when it needs it (CD-37).
- When several harnesses read the same file differently, **the most expensive wins**: always, then conditional, then on-demand. `harnesses` lists every entry that matched, so a reader can see why.
- A skill counts in two parts. Its `load` is `on-demand` and covers the body and other files (`onDemandTokens`). Its description (`descriptionTokens`) is counted by `descriptionLoad`: in `alwaysLoadedTokens` when `always`, in `conditionalTokens` when `conditional`, and nowhere when absent (the description is never loaded). The description counts separately only when its `descriptionLoad` is more expensive than the file's `load`; the file then adds only its body (`tokens − descriptionTokens`). Otherwise (for example a `SKILL.md` imported by CLAUDE.md, so `always`) the description is already in `tokens`.

## 5. Inventory and tokens (CD-29)

- `bytes`: the file's size on disk.
- `tokens`: `ceil(characters / 4)`, from one function so a real tokenizer can be swapped in. Every format labels the number as an estimate (`~` in pretty and agent; the field name and docs in json).
- Totals as in §2. **`alwaysLoadedTokens` is the headline number** in every format.
- **Aliases** (CD-36). Paths that resolve to the same real file (a symlinked file or folder) are aliases (`packages/docs/src/aliases.ts`). The totals count each real file once: an alias group counts as one file with the most expensive `load` and `descriptionLoad` of its paths. The inventory lists every path with its own load, so its rows can add up to more than the totals.

## 6. Staleness (CD-30, CD-31)

Precision over recall. A check that would flag a valid reference is narrowed or dropped. Rule ids:

| Rule                   | Ticket | Flags                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ---------------------- | ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `stale/missing-path`   | CD-30  | A path in backticks or a markdown link that exists neither relative to the file nor to the report root. Skips URLs, globs, anchors, and paths outside the report root. A Cursor rule's `mdc:` link target is checked from the report root only (CD-37).                                                                                                                                                                                                                                                   |
| `stale/missing-script` | CD-30  | `npm run x`, `pnpm x`, `pnpm run x`, `yarn x`, `bun run x` where `x` is not a script in the nearest `package.json` above the file or the root one. Skips package-manager built-in commands that are not scripts (`install`, `add`, `remove`, `exec`, `dlx`, `create`, `init`, `publish`, `version`, `why`, `pkg`, …). `npm test` needs the script. `npm start` does not when a `server.js` sits next to that `package.json` (npm's implicit `node server.js`), so it is flagged only when neither exists. |
| `stale/missing-symbol` | CD-31  | An inline-code identifier that looks like a code symbol (`camelCase`, `PascalCase`, or `name()`), is nowhere in the JS/TS code under the root, and is tied to the repo's own code: a near miss of a name the repo exports (a renamed or removed API), or named next to a JS/TS file that does not declare it. Everything else is silent. Uses the shared `oxc-parser` wrapper (CD-26). Rules below.                                                                                                       |

Each finding carries `file`, `line`, `ref`, and `deadTokens` for its line, computed as in §8. A finding's line is dead text only where it is always-loaded.

How CD-30 narrows its two rules for precision (each skip is a possibly valid reference):

- **Where paths are read.** Code spans that open and close on one line, and markdown link destinations (§3 subset). Inline and image links are reported on their own line; a reference link is reported once, on the line of its definition (`[label]: dest`), whether any link uses it or not; only the first definition of a label counts. Fenced code is not read for paths.
- **Paths in code spans** count only with a `/` and path characters only (no globs, placeholders, `...`, `scheme:`, leading `@ ~ / - #`). Bare names (`index.ts`) are ambiguous and skipped. A span is skipped when:
  - its first segment does not exist from the file's directory or the root (so `owner/repo` is skipped);
  - some repo path ends with it, also as a module specifier (below), so `rules/lattice.json` for `packages/core/src/rules/lattice.json` is skipped;
  - its last segment has no extension, it is not written with a trailing `/`, and its first segment is a conventional branch type (`feat`, `feature`, `fix`, `bugfix`, `hotfix`, `docs`, `chore`, `refactor`, `release`, `test`, `ci`, `build`, `perf`, `style`, `revert`, `wip`, `dependabot`, `renovate`, and plurals): `docs/fix-typo` is a branch name;
  - its sentence, before the span on the same line (from the last `.`, `!`, `?` or `;` followed by a space), has a verb that makes it a path to create (read from prose only: a verb inside a code span, as in `src/new.ts` or `make`, does not count, here or in a list lead-in): `create`, `add`, `new`, `generate` (`regenerate` too), `write` (`written` too), `make`, `touch`, `scaffold`, `rename`, `move`, `emit`, `output` and their inflections ("Create `scripts/deploy.sh`");
  - it is on a list item (`-`, `*`, `+`, `1.`, `1)`) with no sentence break before it on that line (the list marker is not one), and the list's lead-in, the last unindented, non-blank line before the list, ends with `:` and its last sentence has such a verb ("MCP configs are written per agent:" then "- Cursor: `.cursor/mcp.json`"). Blank and indented lines keep the list going (CD-36, from sentry-javascript's vendored dotagents skill).
- **What the text says about the span** (CD-41, from the second dogfood round). A span is also a path to create, or one the text says may not exist, when:
  - right after it comes a parenthetical that creates it or makes it optional: `(or create it)`, `(created on first rename)`, `(generated …)`, `(if it exists)`, `(if they are present)`, `(if present)`, optionally after `or`; after `if it` or `if they` an existence predicate must follow, so "(if it fails, inspect the logs)" does not count, nor does a parenthetical about something else (`(only if new wrappers are needed)`);
  - right after it its existence is the subject: "`docs/adr/` exists", "`x.mdx` does not exist" ("If no `docs/adr/` exists, create it", "Package `packages/linter` exists but …");
  - right before it is `no`: "There is intentionally no `apps/playground/CLAUDE.md`".
  - For `no` and the examples below, a span that starts its line reads the end of the line before it when that line is not blank (a hard wrap: "There is intentionally no" then "`apps/playground/CLAUDE.md`.").
- **Paths to create count across the report** (CD-41). A path that any agent file says to create (a creation verb before it, a creating list lead-in, or a creating parenthetical after it) is not stale in any code span of the report; a markdown link to it is still checked. A path the text only says may not exist (`(if it exists)`, `exists`, `no`) is skipped where it is said, not elsewhere: packmind's hypothetical "Package `packages/linter` exists but …" must not hide another skill's real reference to the gone package. Flashlight's ADR skill says "Create the `docs/adr/` directory lazily", so its other skills' "ADRs in `docs/adr/`" are not stale. Paths are compared after resolving from each base, so `docs/adr/` from two skill folders meets at the root.
- **Examples.** A span in a list after `e.g.`, `eg.`, `for example` or `for instance` (with an optional `,`, `:` or `(`; list items joined by commas, `and` or `or`) is an example, not a reference: "(e.g. `packages/api/.claude/rules/`, `apps/backend/.claude/commands/`)". It is skipped, but does not make the path one to create, even after a creation verb ("Create a config, for example: `src/sample.ts`").
- **Directories** written with a trailing `/` are asked of git with it, so a directory-only ignore pattern (`test-results/`) matches them (CD-41).
- **Links** are not narrowed by the span-only rules above: a link target is meant to exist, so it is flagged even when its first segment is missing or another path ends with it.
- **Cursor `mdc:` links** (CD-37). In a file that reads them (§3), an `mdc:<path>` target is a link target resolved from the report root only, never from the rule's directory, any extension (`mdc:apps/web/env.server.ts` too). It is narrowed as other link targets (globs, `$` and other placeholder characters, generated directories, gitignored paths, a path out of the root). The message says "does not exist relative to the report root". In any other file `mdc:` is a URL and skipped.
- **Both path sources** count a path as existing when a module specifier would find it: a last segment with no extension matches any file named `name.<ext>` in that directory (`helpers/fmt` for `fmt.ts`, the route `api/users` for `users.ts`); any last segment matches `name` plus `.ts .tsx .mts .cts .d.ts .js .jsx .mjs .cjs .json` (`vite.config`); `.js`/`.jsx`/`.mjs`/`.cjs` match `.ts`/`.tsx`, `.tsx`, `.mts`, `.cts` (`report.js` for `report.ts`). They also skip build and install directories (`dist`, `build`, `node_modules`, …), placeholder names (`CD-xx.md`, `foo`, `my-rule`), paths git ignores, and a committed `name.fixture` counts as `name` (ADR 0005).
- **Symlinked folders.** A file reached through a symlinked directory (§3) resolves relative paths from its real directory, then from the root, never from the directory next to the link, which could reach an unrelated file. Scripts check the nearest `package.json` above either path, and the root one. Symbols named next to a file (below) try the same bases.
- **Case.** Every segment of a path is compared case-exactly against its directory's listing, so `docs/Guide.md` is stale next to `docs/guide.md` on every OS, case-insensitive file systems (macOS, Windows) included.
- **Scripts** are read in code spans and in fences with no info string or a shell one (a fence opened inside a blockquote ends where its quote depth drops, as in §3). The info string's first word counts, cut at a `{` attribute block (`bash{1,3}` is shell); one that starts with `{` (`{.js}`) is not shell. A line is split into commands at `&&`, `||`, `;` and `|` outside quotes and backslash escapes, and read up to an unquoted `#` comment; a line with an unclosed quote is not read (`echo "usage; pnpm lint"` runs only `echo`). npm counts only `npm run x`, `npm run-script x`, `npm test` (`t`, `tst`) and `npm start`; every other npm command is ignored. `pnpm t` and `pnpm tst` are `pnpm test`; to yarn, `t` and `tst` are names like any other. A command after `cd`, or with a flag before the script (`pnpm -r build`), is skipped. A script defined by any other `package.json` under the root is ambiguous and skipped. A `package.json` that is not JSON means unknown: nothing is flagged.
- **Binaries.** `pnpm x`, `yarn x`, `yarn run x` and `bun run x` also run a binary `x`, so they are skipped when `x` is a built-in command of that package manager (including those pnpm passes to npm, such as `pkg` and `dist-tag`, and yarn's `access` and `versions`) or a binary: a known list, `node_modules/.bin`, dependency names, workspace `bin` names. When no `node_modules` sits next to the checked `package.json` files and any `package.json` declares a dependency, any name could be a dependency's binary (`@graphql-codegen/cli` installs `graphql-codegen`), so nothing is flagged for these forms. `pnpm run x` needs a script: it never falls back to a binary.
- **Dead tokens** of a finding in a skill whose description alone is always loaded: the finding's line counts only when it lies in the description's source lines (the `description:` key and its indented continuation, or else the body's first paragraph), as its share of `descriptionTokens`; any other line counts 0.

### Symbol candidates (CD-31)

- **Read:** code spans opened and closed by a single backtick on the same line, outside fenced code, in markdown agent files (`.md`, `.mdc`, `.markdown`, `.cursorrules`, `.windsurfrules`). A backtick inside a longer span (``` ``a `b` c`` ```) is content, never a delimiter.
- **A candidate** is a span whose whole content is a camelCase identifier with at least one hump (`loadConfig`; not `parseURL`), a PascalCase identifier with at least two humps (`ParsedFile`; not `Config`), or a call `name()` / `name(args)`. Dotted names, paths, flags, `snake_case` (also as a call: `get_user()`), `SCREAMING_CASE`, generics and `[]` suffixes are never candidates.
- **Skipped:** keywords (`import()`), globals of the running Node and of browsers, test runners and CommonJS, built-in methods (`forEach()`), TypeScript utility types, test-runner and Testing Library APIs (`toBeCalledWith`, `getByRole`, `requireActual`), React's built-in hooks, and product names (`TypeScript`, `GitHub`).
- **Missing** when the name occurs as a whole word on no line of a source file under the root that is not a comment line (`//`, `/*`, ` *`, `<!--` at its start). Source files are discovery's walk (same skip list and ignored paths): JS/TS (`.js .jsx .mjs .cjs .ts .tsx .mts .cts`, `.d.ts` included), plus `.vue`, `.svelte` and `.astro` as text. Unicode escapes are decoded first (`load\u0043onfig` is `loadConfig`). The search is textual and errs towards silence: a name in a string or a trailing comment counts as present. A root with no JS/TS file gets no findings.
- **Flagged** only when a missing name is tied to the repo's own code; a name that is merely absent is far more often a library API (`useQuery`, `defineConfig()`), a name from another language (`NewServer()`) or code the tool cannot see (codegen, `build/`) than a stale reference. Tied means one of:
  1. **Near miss of an export.** Some JS/TS file under the root exports a name `E` (confirmed by parsing that file; a file with a syntax error confirms nothing) such that either
     - **a typo inside the name:** the shorter of the two names has at least 7 characters and they are 1 edit apart, or at least 12 characters and 2 edits apart (insert, delete, substitute, swap neighbours), and the edits are inside both names: after their longest common prefix (at least one character) a common suffix of at least one character remains. `laodConfig` / `loadConfig`, `ParsedFile` / `ParseFile`, `getUsersById` / `getUserById`; never a trailing `s`, `es` or digit (`readFile` / `readFiles`, `useAuth0` / `useAuth`, `getStaticPaths2`), a leading character (`IUserService`) or a first-letter case change: those are far more often a library's name than a typo; or
     - **a renamed leading verb:** the same number of words (two or more, split at case changes and digits), the same words after the first, at least 6 characters of them, and two different first words that are both in this fixed list of action verbs: `load parse read write save get set fetch create make build init register validate handle render update delete remove add find resolve compute format convert transform generate process send start stop sync merge normalize serialize encode decode compile apply reset`. `loadConfig` / `parseConfig`; not `HttpClient` / `ApiClient`, `profileSchema` / `userSchema` (nouns), `useForm` / `createForm` (`use` is not listed), `defineConfig` / `loadConfig` (`define` is not listed: `defineConfig()` is a library API in Vite, Vitest, ESLint and others), `createRoot` / `findRoot` (tail under 6).

     The message names the closest `E` (fewest edits, then a renamed verb, then by name) and its file: "did you mean `parseConfig` (exported by `src/index.ts`)?". Silent when the same line names `E` as a whole word ("use `ApiClient`, not `HttpClient`": a contrast, not a stale name). Exports are shortlisted from `export` at the start of a line (an `export { … }` list may span lines) and confirmed by parsing at most 8 files per name; past that the name stays silent.

  2. **Named next to a file.** The same line names a relative JS/TS path, in a code span or a valid inline link (the link reader of §3: an escaped `\[` or a missing `)` is no link), that resolves (from the agent file's real directory, then from the root) to a regular file whose real path, symlinks and symlinked parent directories resolved, is inside the real root, and that file parses and neither declares, exports nor uses the name. The file is read even when the walk skips it (`build/`).

  A named file decides first: when any file the line names holds the name, or its names are **unknown**, the occurrence is silent even if a near miss exists elsewhere. Unknown means it does not parse, or it exports opaquely: `export * from …` (any target; `export * as ns` is known), `export =`, an anonymous or expression default export (importable under any name), `module.exports =` anything but an object literal (`module.exports.helper = …` is known), or a compiled `export *` helper (`__exportStar`, `__reExport`).

  - **Intent** (CD-41): a candidate is silent when every span that writes it on its line is a name to create or an example by the rules for paths above (not one the text only says exists: "`usersController` exists" is still checked) ("register the new `productsController`", "(e.g., `StandardService`, `RuleService`)").

  A symbol that is still used somewhere but no longer exported, and a removed name with no near miss, are misses, which §14 concern 5 accepts.

- **Cost:** no candidate, no source read. Otherwise one regex pass per source file for presence; the export shortlist only when a missing name can have a near miss at all (7+ characters, or a listed leading verb with a 6+ character tail), with a constant-time pre-check per exported name (first and last character and length, or the tail); parsing only to confirm a near miss (bounded) or a named file.

## 7. Duplication (CD-32)

- **Unit:** a markdown section (a heading and its body), or a paragraph in a file without headings. A heading alone is never a duplicate.
  - Frontmatter and fenced code (as in §3, including fences inside blockquotes, which also end with their blockquote) are skipped. A heading is an ATX heading (`#` to `######`, indented 0 to 3 spaces, outside fences); setext headings are prose. Text before the first heading is a section without a heading. A section's lines run from its heading to its last non-blank line before the next heading. Blank lines and fenced code inside a section end a paragraph, and so a sentence.
  - The heading text and fenced code are boilerplate: never compared. Sections with fewer than **8** distinct content words are not compared (too little text to tell a rule from a common phrase).
- **Compare:** normalize case, whitespace and markdown markup; split into sentence shingles; a pair of sections in **different** agent files is a duplicate at similarity ≥ 0.8. Duplicates within one file are ignored.
  - **Normalize:** lower case; link and image destinations (parsed as the reference reader does, §3: balanced parentheses and backslash escapes, so `docs/a(b)/x.md` goes whole), reference labels, link definitions and HTML tags dropped (link text kept); code-span words kept as **code tokens**; emphasis, blockquote, list and table markers dropped. One left-to-right pass per line: linear, whatever brackets are left unclosed.
  - **Sentence shingles:** sentences end at `.` `!` `?` `;` `:` followed by a space or the end, at blank lines, and before list items and table rows (a hard line wrap does not end one). Each sentence is the set of its tokens: prose words with stopwords dropped and stemmed by a light English suffix stemmer (`-s`, `-ies`/`-ied`, `-ed`, `-ing`, final `-e` on words over 4 letters, doubled final consonant; a short consonant-vowel-consonant stem gets its `e` back, so `used`/`using` → `use` and `notes`/`noting` → `note`); every negation (`not`, `no`, `never`, `nor`, `none`, `nothing`, `cannot`, any `-n't` form, `avoid`, `forbid`, `prohibit`, `disallow` and their inflections) as one **negation token**; code-span words literal, unstemmed, with stopwords kept; and a code span that is more than one word also gives one **code signature** token, the whole span with whitespace collapsed and case folded, so operators and word order count (`check(age >= 18)` / `check(age <= 18)`, `copy(src, dest)` / `copy(dest, src)` never match).
  - **Distinctive tokens:** code tokens, the negation token, and prose words that are not in the common-word list (`packages/docs/src/checks/common-words.ts`: general English and everyday software words, about 1,200; a tool, package or product name, an acronym or a number is not in it). A list that misses a word only costs recall.
  - **Sentence match:** two sentences match when (1) neither has a distinctive token the other lacks, so opposite polarity (`Do not commit secrets` / `Commit secrets`, `Always mock` / `Never mock`), a different tool name (`pnpm`/`npm`) or a different code span never matches; (2) they share at least **2** content words (the negation token not counted), and when they share exactly 2, at most **1** other word in all; (3) the Jaccard index of their token sets is ≥ **0.5**. Matches are paired one to one, best score first, then by position. Identical sentences are scored once per pair of distinct sentences and paired as groups, with the same result, so a section that repeats one sentence many times costs as much as one that says it once.
  - **Section similarity:** the Jaccard index over sentences, with matched sentences counted as shared: `m / (|A| + |B| − m)` for `m` matched pairs. Duplicate at ≥ **0.8**. It is 0 when one side has a word left unmatched in two or more of the matched pairs: the same template about a different subject (two `## Commands` lists for different packages).
  - **Scale:** candidates come from an inverted index over sentence prefixes (prefix filtering on a rare-first word order). Words in more than **16** sentences are not indexed: too common to point at a rule, and their posting lists make the search quadratic. A duplicate has at least 80% of each section's sentences matched, so only a section's `n − ceil(0.8·n) + 1` rarest sentences probe the index. Each candidate pair of sections is then compared in full on every word. Work is bounded by sentences × prefix length × 16 for candidates, and by distinct sentences × distinct sentences for each candidate pair; a pair is missed only when none of its probe sentences shares an indexed word with its match (recall, never precision).
  - **One file:** paths that resolve to the same real file (a symlink, such as `CLAUDE.md` → `AGENTS.md`) are one file: only the first by path is compared, so they are never duplicates of each other. It carries the harnesses of all its paths and the most expensive of their loads, so a tool that reads it through any path counts for dead text (`CLAUDE.md` → `AGENTS.md` is read by Claude Code too). Files are sorted by path inside the check, so results never depend on discovery order.
- **Report:** one `duplicate/section` finding per file involved, at the section's first line, with `related` pointing at the other copy (with more than two copies, the first other copy by path, then line). Severity `warn`.
- **Whole copied files (CD-42):** when two agent files are copies of each other as a whole, each gets **one** finding instead of one per section. A file's **compared sections** are its units that pass the 8-word minimum; frontmatter, fenced code, headings and short sections are never compared, so they neither make nor break a whole copy (mirrored skills with different frontmatter are whole copies).
  - Files F and G (different real files) are **whole copies** when each has at least **2** compared sections, every compared section of F is in G, and every compared section of G is in F. A section is in the other file when it was paired with one of its sections (above), or, for a file pair that has at least one such pair, when the other file has a section with the same normalized sentences or a section it duplicates compared in full. The sections compared in full come from the same prefix filtering as above, with words ranked and capped (16) by how many sentences of the two files hold them: a word too common across the repo is usually rare within one file pair, and the work stays about the pair's size instead of its section counts multiplied. The fill matters on mirrored repos: a section whose words are all too common to index is never a candidate (Scale), and identical text scores below 0.8 when some of its sentences have one content word (they match nothing, not even themselves). It only decides the report's shape: dead text still comes from the pairs found above.
  - Symmetric by definition: a file that holds a subset of another (G has sections A, B; F has A, B, C) is a partial copy, and both keep per-section findings. A file whose sections repeat two different files is not a whole copy of either. A file with one compared section keeps its per-section finding: it is one finding already, and it names the heading.
  - The finding is at the file's first compared section (not line 1, which is often frontmatter that may differ), with `endLine` its last compared section's last line, `related` the first whole copy by path at that file's first compared section (so a pair points at each other, as two section findings do), and the message `This file repeats <path>, section for section (<n> sections).` With 3 or more whole copies, each file gets one finding. A whole-copied file reports only its whole-file finding, even when a section also repeats a third file in part; that third file's own findings still point back.
  - Its `deadTokens` is the sum of its sections' `deadTokens` (each computed as below), and its dead lines are those sections' lines, so the totals and the score (§8) are the same as with one finding per section. Its span holds live sections and the text between sections too, so the report gives its dead sections' line ranges as `deadLines` (only with dead tokens; Copilot round 2 on PR #52).
  - It is **removable** (`removable: true`) only when every compared section is dead for **every** tool that loads the file: each of its tools loads an earlier copy of that section always. A section can be dead for one tool and the only copy another reads (`AGENTS.md` imported by `CLAUDE.md` while Claude Code also loads `.claude/CLAUDE.md`), and a file can hold a live section beside dead ones (`AGENTS.md` and `CLAUDE.md` copies, with Testing also in `.claude/rules/testing.md`: only Testing in `CLAUDE.md` is dead). Neither is removable: deleting it would lose live instructions.
- **Dead text:** a copy is dead text only when one **agent tool** loads it always and also loads an earlier copy of the same group always (earlier by path, then line). The agent tool is the product that reads a file (the registry entry's `tool`, §3; a file's tools come from its `harnesses`, so an imported file is read by its importer's tool too). So `CLAUDE.md` and `AGENTS.md` with the same section are both reported but neither is dead (Claude Code reads one, AGENTS.md readers the other); when `CLAUDE.md` `@`-imports `AGENTS.md`, Claude Code loads both and the later copy is dead; `CLAUDE.md` and `.claude/CLAUDE.md` are both loaded by Claude Code, so the later one is dead. A copy in a conditional or on-demand file is never dead. The tool set is per file, not per harness load: a file always-loaded by one tool and linked on-demand by another counts as always-loaded by both (rare; it can only overstate). Copies are grouped transitively (a copy of a copy is in the same group); a finding's `deadTokens` covers its section's lines (§8), and is 0 for a copy that is not dead.
- The 0.8 threshold is a starting value. Changes made during dogfooding are recorded here with the reason.

**Tuning (CD-32, concern 8).** Exact sentence shingles fail the `duplicated` fixture, which rewords every sentence: no two sentences are equal. Plain word-set Jaccard over whole sections scores the fixture pair 0.69, below 0.8, while unrelated sections reach 0.50, so no threshold separates them safely. So the shingles stay sentences, made fuzzy: a sentence is a set of stemmed content words, and two sentences match at word Jaccard ≥ 0.5. The section threshold stays 0.8. Measured with this rule: the fixture pair scores 1.0 (all four sentence pairs match). Over the 35 tracked markdown files of this repo plus one CLAUDE.md/AGENTS.md pair from elsewhere, all read as agent files (270 sections, 32,581 cross-file pairs), the highest unrelated pair scores 0.29, and the real duplicates (the byte-identical CLAUDE.md/AGENTS.md pair, ten sections) score 1.0.

**Precision fixes (CD-32 review).** Word-set Jaccard ≥ 0.5 alone matched opposite rules (`not`, `no`, `do` were stopwords) and same-template sentences about different tools or packages (`Use pnpm for package installs` / `Use npm for package installs` is 0.6). Negations are now one token that must match, distinctive tokens must match, and short sentences need 2 shared words with at most 1 other. A threshold alone cannot do this: the fixture's `Write a failing test first` / `Write a failing test before the fix` (0.5) differs by common words only, the tool template (0.6) by a name. The `instead` adverb joined the stopwords so the fixture's `fix the cause instead` / `fix the underlying cause` shares 2 words with 1 other. The fixture pair still scores 1.0.

## 8. Score (CD-33)

```
score = round(100 × (alwaysLoadedTokens − deadTokens) / alwaysLoadedTokens)
score = null when alwaysLoadedTokens is 0
```

An integer from 0 to 100. Conditional and on-demand tokens do not change the score; they are reported alongside it ([ADR 0003](adr/0003-score.md)). The number of agent files or findings is never rewarded.

### Dead tokens

Token estimates are not additive across lines (`ceil` per line overcounts), and a stale line can sit inside a duplicated section. So dead tokens are computed per file, once, from character ranges:

1. A file's **always-loaded text** is the whole file when its `load` is `always`, its description when it is a skill with `descriptionLoad: always`, and nothing otherwise. Its always-loaded tokens are the estimate (§5) of that text.
2. Its **dead ranges** are the lines of its stale findings and the lines of its dead duplicate copies (§7: only where one agent tool loads an earlier copy too), intersected with its always-loaded text, and merged so overlapping text counts once. A line is its characters (code points) with its line break, so a file whose every line is dead has 0 live tokens. A skill's always-loaded description text is its description's source lines (§6).
3. `fileDead = round(fileAlwaysTokens × deadChars / alwaysChars)`, and `fileDead = 0` when `alwaysChars` is 0 (no always-loaded text, or an empty file). It can never exceed the file's always-loaded tokens and is never `NaN`.
4. `totals.deadTokens` is the sum of `fileDead`, so the score stays within 0 to 100.
5. **Symlinked paths.** Paths that resolve to the same real file share one alias mapping (`packages/docs/src/aliases.ts`) with the duplicate check (§7) and the totals (§5). A finding on any path of an alias group has its dead lines counted on the group's first path whose `load` is `always` (a conditional `.claude/rules/z.md`, or a skill whose description alone is always loaded, that the root `CLAUDE.md` symlinks to counts on `CLAUDE.md`, body lines included). With no such path, it counts on the group's first path that has always-loaded text. Every path of one real file lands on the same entry and is merged with its dead lines, so nothing counts twice, just as the totals count the file once.

A finding's own `deadTokens` uses the same formula on its range alone, with the same zero rule. It orders findings in the agent format; findings can overlap, so their `deadTokens` are not summed.

## 9. Output formats (CD-33)

Same conventions as crashdummy:

- **pretty** (default): always-loaded tokens and the score first, then files by load type, then findings. Colour only on a TTY without `NO_COLOR`.
- **agent:** plain text, at most 25 lines, no colour. Score and always-loaded tokens first, then findings ordered by `deadTokens`, phrased as fixes ("Remove the duplicate Testing section from CLAUDE.md; it repeats .cursor/rules/testing.mdc:6.").
  - A whole copied file (§7) is one line about the file: removable, "Remove the duplicate file .claude/CLAUDE.md (~90 dead tokens); it repeats CLAUDE.md section for section."; otherwise "... repeats ... section for section; keep one copy and symlink or reference it from the other path.", with "(~40 dead tokens in 1 of 2 sections)" when some sections are dead (a symlink makes the paths one file, §7). The file is never advised for deletion unless it is removable. Findings inside a removable whole copy's span are suppressed as for a section; a whole copy that is not removable is not removed, so nothing inside it is suppressed.
  - A dead duplicate copy's line names its section's lines (`docs/agent-rules.md:7-11`). Findings inside that section are **suppressed**: removing the section fixes them, so the removal line counts them instead ("That also fixes 2 findings inside it.") and the 25 lines go to other work. A copy that is not dead is not removed, so nothing inside it is suppressed. Its line says to keep one copy and reference it from the other file, without saying why it is not dead (different tools, or one copy conditional).
- **Shared dead lines** (pretty and agent): findings in one file whose dead lines overlap (several references on one line, a stale line inside a dead duplicate section; a finding's dead lines are its `deadLines` when given, else its `line`..`endLine`) each show their own `deadTokens`, which are not additive. Each such finding is labelled "shared with N other findings", and pretty adds a note that the dead total counts shared lines once. In agent, suppressed findings are not counted as sharing.
- **json:** the `DocsReport`, sorted as in §2, byte-identical for the same input.

`packages/docs/src/format.ts` uses the shared reporter plumbing from `@crashdummy/shared` (`stableJson`, `capLines`, `painter`, `useColor`). The json schema is documented in `packages/docs/README.md`.

## 10. Non-functional

- **Never writes.** No file is created, changed or deleted under the report root or anywhere else ([ADR 0001](adr/0001-report-only.md)).
- **No network, no LLM.**
- **Speed:** under 300 ms on the bench cases (`bench/docs.mjs`: a repo with 10 agent files, and this repo), including Node startup, built bundle.
  - **Measured (CD-34).** About 100 ms on each bench case.
  - **Large repos are outside the budget (CD-35).** The budget holds for the bench cases only. On the large dogfood repos (7,000 to 44,000 JS/TS files, or hundreds of agent files) a run takes about 0.7 to 2.7 s, and that is accepted: what costs the time is listing the tree (`git ls-files`, the walk, discovery), `stale/missing-symbol` reading and searching every JS/TS file, and comparing the text of hundreds of agent files, and the measured ways around it either gain nothing (parallel reads, a `git grep` prefilter), drop the check's only true positives (turning it off past a size) or write a cache (against [ADR 0001](adr/0001-report-only.md)). Every check runs at every size, and output never depends on repo size or on time.
  - **Tracked.** `node bench/docs.mjs --record` appends median wall time and a per-phase breakdown (from `CRASHDUMMY_DOCS_TIMING=1`, never part of the report) with the machine and commit to `bench/docs-history.jsonl`, before each release and with each speed change ([dogfood-results.md](dogfood-results.md#large-repos-cd-35)).
- **Dependencies:** at most 5 production dependencies (CI `check:deps`). `oxc-parser` is the first, added with CD-26/CD-31.
- **Separation:** no dependency on the crashdummy tests product ([ADR 0004](adr/0004-separate-product-shared-core.md)).

## 11. Verification

| #   | What                     | How                                                                                                                                                                                                                                                                                                                                   | Runs                       |
| --- | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- |
| 1   | Fixtures                 | Each fixture's README `## Expected` block is asserted against the json report: files, load types, findings, score.                                                                                                                                                                                                                    | CI, from each check ticket |
| 2   | Precision on real repos  | Every finding from dogfood runs has a dogfood verdict in `packages/docs/test/dogfood/verdicts.json` (repo, commit, file, line, rule, verdict). A test re-runs the tool at those commits' recorded findings and fails if any false positive is still reported. Content of external repos is not committed: only findings and verdicts. | CI (CD-34)                 |
| 3   | Never writes             | Hash every fixture tree before and after a run in every format; they must match. A source test fails if `packages/docs/src` imports a filesystem write API.                                                                                                                                                                           | CI, from CD-28             |
| 4   | Deterministic and stable | Two runs give byte-identical json. A shape snapshot fails on any change to the report type without a `version` decision.                                                                                                                                                                                                              | CI, from CD-29             |
| 5   | Fast                     | A bench runs the built bin on the bench cases (10 agent files, this repo) against the 300 ms budget, using the crashdummy bench harness (CD-5). Large repos are outside the budget (§10); their phase timings are recorded in `bench/docs-history.jsonl`.                                                                             | CI (CD-34)                 |
| 6   | Outcome                  | Run on the crashdummy repo, act on the report, run again: always-loaded tokens go down and the score goes up. Recorded in CD-34.                                                                                                                                                                                                      | Once                       |

Precision bar: 100% on fixtures and on the labelled dogfood set. Recall is not measured in v0.

Row 2 runs as `packages/docs/test/dogfood.test.ts` over checkouts fetched by `packages/docs/test/dogfood/fetch.mjs` (skipped locally without them, required in CI). Row 5 runs as `node bench/docs.mjs` in CI. Results of the first dogfood round: [dogfood-results.md](dogfood-results.md).

## 12. Delivery

- **One PR per ticket.** Each PR's first commit is its plan, `docs/crashdummy-docs/plans/CD-xx.md` (files that change, order of work, risks, proof), followed by the implementation on the same branch. The plan is reviewed with the code.
- **Order:** CD-28 (discovery) first: everything reads its output. Then CD-30, CD-32 and CD-26 → CD-31 in parallel. Then CD-29 and CD-33. CD-34 last. At most three PRs in flight.
- **Gates per PR:** the full test suite, a fresh-context verifier subagent that reports only, then two Copilot review rounds with fixes in between. The human owner merges. Agents never merge or publish.
- **Linear:** each ticket links to its section here. Linear holds status; this spec holds decisions. A change of decision updates this spec in the same PR.

## 13. Changes to existing work

- **CD-24 (PR #24):** report type changes as in §2 (done in CD-28/CD-29).
- **CD-27 (PR #25):** fixture READMEs move to three load types: the nested `packages/api/AGENTS.md` and `.cursor/rules/ts-files.mdc` in `mixed-harness` become `conditional`; skill files list `descriptionTokens` behaviour.
- **CD-28, CD-29:** scope grows by the `conditional` load type, the three extra registry entries, `@path` imports, and the skip list.

## 14. Concerns

1. **Cursor and Windsurf rules were unverified (`.cursor/rules` verified in CD-37).** Their docs moved (cursor.com redirects to a "Grok Build" docs site, docs.windsurf.com to docs.devin.ai) and could not be read. Entries are provisional until CD-34. CD-34 could not reach those docs either; they stay provisional until someone reads them. CD-37 read Cursor's rules page (cursor.com/docs/context/rules, served from docs.grok.com/build/agents-window/rules): `.cursor/rules` and file references from rules (on-demand) are now verified (§3). `.cursorrules` is not on that page and the Windsurf docs are still unread, so `cursor-legacy` and both Windsurf entries stay provisional.
2. **AGENTS.md means different things to different harnesses.** Claude Code skips AGENTS.md when a CLAUDE.md exists; Copilot uses the nearest one. Most-expensive-wins overstates cost for a team that uses only Claude Code. Accepted: the tool must never understate, and `harnesses` shows the reason.
3. **Gemini CLI's docs contradict each other** on when nested GEMINI.md files load (just-in-time vs. scanned at start). We treat them as conditional.
4. **Token estimates are rough.** `chars / 4` is off for code-heavy or non-English text. Every format says it is an estimate.
5. **Symbol detection is ambiguous by nature.** A backticked `Config` may be a type, a word, or a symbol in another language. CD-31 keeps a narrow pattern, skips anything ambiguous, and flags a missing name only as a near miss of a repo export or next to a JS/TS file that lacks it (§6); false negatives are accepted.
6. **Skipping `fixtures/`** hides real agent files a project keeps there. Accepted for v0 (recall is not measured); revisit with config.
7. **Dogfood verdicts depend on external repos** at pinned commits. Only findings and verdicts are committed, never their content, so licences are not an issue; a deleted upstream repo makes its verdicts unverifiable, not wrong.
8. **The duplication threshold may not fit the fixture.** The `duplicated` fixture rewords every sentence, so exact sentence shingles may stay under 0.8. CD-32 may tune the shingling (for example word n-grams) or the threshold, and records the change in §7; it must not weaken the fixture to pass.
