# mixed-harness

One of every discovery format. Nothing is stale or duplicated, so this fixture tests discovery, load types, sizes and token totals.

| File | Format | Load |
| --- | --- | --- |
| `AGENTS.md` | root `AGENTS.md` | always |
| `packages/api/AGENTS.md` | nested `AGENTS.md` (applies to its subtree) | conditional |
| `CLAUDE.md` | `CLAUDE.md` | always |
| `.cursor/rules/always.mdc` | cursor rule, `alwaysApply: true` | always |
| `.cursor/rules/ts-files.mdc` | cursor rule, `globs` | conditional |
| `.github/copilot-instructions.md` | Copilot | always |
| `.claude/skills/release/SKILL.md` | skill | on-demand (body); description always |
| `.claude/skills/release/reference/checklist.md` | file linked from the skill | on-demand |

The skill counts twice. Its frontmatter `description` is always loaded: it is reported as the file's `descriptionTokens` and counted in `alwaysLoadedTokens`. The rest of `SKILL.md` and its reference file are on-demand and counted in `onDemandTokens`. The file's `load` is `on-demand`.

`package.json` and `src/index.ts` are ordinary repo files, not agent-facing.

## Expected

Sizes are bytes on disk (LF line endings) and `tokens` is the low-end estimate (spec §5). Totals: always-loaded 107 = `always.mdc` 24 + Copilot 15 + `AGENTS.md` 39 + `CLAUDE.md` 16 + the skill's description 13. Conditional 51 = `ts-files.mdc` 28 + `packages/api/AGENTS.md` 23. On-demand 55 = the skill body (44 − 13 = 31) + `checklist.md` 24.

```json
{
  "files": [
    {
      "path": ".claude/skills/release/SKILL.md",
      "load": "on-demand",
      "bytes": 164,
      "tokens": 44,
      "descriptionTokens": 13,
      "descriptionLoad": "always"
    },
    { "path": ".claude/skills/release/reference/checklist.md", "load": "on-demand", "bytes": 79, "tokens": 24 },
    { "path": ".cursor/rules/always.mdc", "load": "always", "bytes": 107, "tokens": 24 },
    { "path": ".cursor/rules/ts-files.mdc", "load": "conditional", "bytes": 105, "tokens": 28 },
    { "path": ".github/copilot-instructions.md", "load": "always", "bytes": 65, "tokens": 15 },
    { "path": "AGENTS.md", "load": "always", "bytes": 145, "tokens": 39 },
    { "path": "CLAUDE.md", "load": "always", "bytes": 76, "tokens": 16 },
    { "path": "packages/api/AGENTS.md", "load": "conditional", "bytes": 107, "tokens": 23 }
  ],
  "findings": [],
  "totals": { "alwaysLoadedTokens": 107, "conditionalTokens": 51, "onDemandTokens": 55 },
  "score": 100
}
```
