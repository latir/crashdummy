# @crashdummy/docs

Audits agent-facing text (`AGENTS.md`, `CLAUDE.md`, cursor and windsurf rules, Copilot instructions, skills) and reports what is stale, duplicated or costing context. It only reports: it never edits or deletes anything.

```
crashdummy-docs [path] [--format pretty|agent|json] [--help] [--version]
```

- `path` defaults to the current directory: the **report root**. Every path in the report is relative to it, with forward slashes.
- Exit code 0 whenever a report prints, with or without findings; 3 on a tool error (unknown flag or format, path is not a directory). There is no failing exit for findings.
- Token counts are estimates: `ceil(characters / 4)`.

The full contract is [the spec](../../docs/crashdummy-docs/spec.md).

## Score

```
score = round(100 × (alwaysLoadedTokens − deadTokens) / alwaysLoadedTokens)
```

An integer from 0 to 100, or `null` when nothing is always loaded. Dead tokens are the lines of stale findings and of always-loaded duplicate copies that an agent tool already loads earlier, merged per file so overlapping text counts once. Conditional and on-demand tokens are reported next to the score but do not move it. Read the score together with `alwaysLoadedTokens`: the score is a ratio, so it does not show growth.

## Formats

- **pretty** (default): the always-loaded total and the score first, then the totals, the files by load type, then the findings grouped by file. Colour only on a terminal without `NO_COLOR`.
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
  tokens: number; // estimate of the whole file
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
}
```

Every token number is an estimate. Sum `totals.deadTokens`, not the findings' `deadTokens`: overlapping findings count once per file only in the total.
