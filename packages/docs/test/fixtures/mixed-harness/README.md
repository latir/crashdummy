# mixed-harness

One of every discovery format. Nothing is stale or duplicated, so this fixture tests discovery and load type only.

| File | Format | Load |
| --- | --- | --- |
| `AGENTS.md` | root `AGENTS.md` | always |
| `packages/api/AGENTS.md` | nested `AGENTS.md` (applies to its subtree) | on-demand |
| `CLAUDE.md` | `CLAUDE.md` | always |
| `.cursor/rules/always.mdc` | cursor rule, `alwaysApply: true` | always |
| `.cursor/rules/ts-files.mdc` | cursor rule, `globs` | on-demand |
| `.github/copilot-instructions.md` | Copilot | always |
| `.claude/skills/release/SKILL.md` | skill. Its frontmatter `description` is always loaded and is counted separately | on-demand |
| `.claude/skills/release/reference/checklist.md` | file linked from the skill | on-demand |

`package.json` and `src/index.ts` are ordinary repo files, not agent-facing.

## Expected

```json
{
  "files": [
    { "path": ".claude/skills/release/SKILL.md", "load": "on-demand" },
    { "path": ".claude/skills/release/reference/checklist.md", "load": "on-demand" },
    { "path": ".cursor/rules/always.mdc", "load": "always" },
    { "path": ".cursor/rules/ts-files.mdc", "load": "on-demand" },
    { "path": ".github/copilot-instructions.md", "load": "always" },
    { "path": "AGENTS.md", "load": "always" },
    { "path": "CLAUDE.md", "load": "always" },
    { "path": "packages/api/AGENTS.md", "load": "on-demand" }
  ],
  "findings": [],
  "score": 100
}
```
