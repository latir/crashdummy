# mixed-harness

One of every discovery format. Nothing is stale or duplicated, so this fixture tests discovery, load types, sizes and token totals.

| File                                            | Format                                      | Load                                 |
| ----------------------------------------------- | ------------------------------------------- | ------------------------------------ |
| `AGENTS.md`                                     | root `AGENTS.md`                            | always                               |
| `packages/api/AGENTS.md`                        | nested `AGENTS.md` (applies to its subtree) | conditional                          |
| `CLAUDE.md`                                     | `CLAUDE.md`                                 | always                               |
| `.cursor/rules/always.mdc`                      | cursor rule, `alwaysApply: true`            | always                               |
| `.cursor/rules/ts-files.mdc`                    | cursor rule, `globs`                        | conditional                          |
| `.github/copilot-instructions.md`               | Copilot                                     | always                               |
| `.claude/skills/release/SKILL.md`               | skill                                       | on-demand (body); description always |
| `.claude/skills/release/reference/checklist.md` | file linked from the skill                  | on-demand                            |

The skill counts twice. Its frontmatter `description` is always loaded: it is reported as the file's `descriptionTokens` and counted in `alwaysLoadedTokens`. The rest of `SKILL.md` and its reference file are on-demand and counted in `onDemandTokens`. The file's `load` is `on-demand`.

`package.json` and `src/index.ts` are ordinary repo files, not agent-facing.

## Expected

Sizes are bytes on disk (LF line endings) and `tokens = ceil(characters / 4)`, an estimate (spec §5). Totals: always-loaded 114 = `always.mdc` 27 + Copilot 17 + `AGENTS.md` 37 + `CLAUDE.md` 19 + the skill's description 14. Conditional 54 = `ts-files.mdc` 27 + `packages/api/AGENTS.md` 27. On-demand 47 = the skill body (41 − 14 = 27) + `checklist.md` 20.

```json
{
  "files": [
    {
      "path": ".claude/skills/release/SKILL.md",
      "load": "on-demand",
      "bytes": 164,
      "tokens": 41,
      "descriptionTokens": 14,
      "descriptionLoad": "always"
    },
    {
      "path": ".claude/skills/release/reference/checklist.md",
      "load": "on-demand",
      "bytes": 79,
      "tokens": 20
    },
    { "path": ".cursor/rules/always.mdc", "load": "always", "bytes": 107, "tokens": 27 },
    { "path": ".cursor/rules/ts-files.mdc", "load": "conditional", "bytes": 105, "tokens": 27 },
    { "path": ".github/copilot-instructions.md", "load": "always", "bytes": 65, "tokens": 17 },
    { "path": "AGENTS.md", "load": "always", "bytes": 145, "tokens": 37 },
    { "path": "CLAUDE.md", "load": "always", "bytes": 76, "tokens": 19 },
    { "path": "packages/api/AGENTS.md", "load": "conditional", "bytes": 107, "tokens": 27 }
  ],
  "findings": [],
  "totals": { "alwaysLoadedTokens": 114, "conditionalTokens": 54, "onDemandTokens": 47 },
  "score": 100
}
```
