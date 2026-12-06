# mixed-harness

One of every discovery format. Nothing is stale or duplicated, so this fixture tests discovery and load type only.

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

```json
{
  "files": [
    { "path": ".claude/skills/release/SKILL.md", "load": "on-demand" },
    { "path": ".claude/skills/release/reference/checklist.md", "load": "on-demand" },
    { "path": ".cursor/rules/always.mdc", "load": "always" },
    { "path": ".cursor/rules/ts-files.mdc", "load": "conditional" },
    { "path": ".github/copilot-instructions.md", "load": "always" },
    { "path": "AGENTS.md", "load": "always" },
    { "path": "CLAUDE.md", "load": "always" },
    { "path": "packages/api/AGENTS.md", "load": "conditional" }
  ],
  "findings": [],
  "score": 100
}
```
