# agent-definitions

Subagent definitions and the skill folders added in CD-53, plus formats that stay undiscovered because no doc the registry cites says a tool loads them (spec §3). Nothing is stale or duplicated: this fixture tests discovery, load types and description loads.

| File                                     | Format                                                   | Load                                    |
| ---------------------------------------- | -------------------------------------------------------- | --------------------------------------- |
| `.claude/agents/reviewer.md`             | Claude Code subagent                                     | on-demand (body); description always    |
| `.claude/agents/review/security.md`      | Claude Code subagent in a subfolder (scanned recursively) | on-demand; description always           |
| `.claude/agents/README.md`               | no `name`: documentation, not a subagent                 | not discovered                          |
| `apps/web/.claude/agents/web.md`         | nested `.claude/agents` (scanned from its subtree)       | on-demand; description conditional      |
| `.cursor/agents/verifier.md`             | Cursor subagent                                          | on-demand; description always           |
| `.github/skills/ci/SKILL.md`             | Copilot skill                                            | on-demand; description always           |
| `.opencode/skills/release/SKILL.md`      | OpenCode skill                                           | on-demand; description always           |
| `.opencode/skills/bare/SKILL.md`         | OpenCode skill without a description: never listed       | on-demand; no description load          |
| `apps/web/.cursor/rules/web.mdc`         | nested `.cursor/rules`: not documented                   | not discovered                          |
| `.gitlab/duo/skills/ci/SKILL.md`         | GitLab Duo names `skills/` and `.agents/skills/` only     | not discovered                          |
| `.cursor/commands/ship.md`               | no documented project location                           | not discovered                          |

## Expected

Sizes are bytes on disk (LF line endings) and `tokens` is the low-end estimate (spec §5). Always-loaded 31 = the descriptions of `reviewer.md` 9 + `security.md` 6 + `verifier.md` 6 + the Copilot skill 5 + the `release` skill 5. Conditional 6 = the description of `apps/web/.claude/agents/web.md`. On-demand 143 = each file less its description: 24 + 20 + 19 + 25 + 15 + 19 + 21.

```json
{
  "files": [
    {
      "path": ".claude/agents/review/security.md",
      "load": "on-demand",
      "bytes": 119,
      "tokens": 26,
      "descriptionTokens": 6,
      "descriptionLoad": "always"
    },
    {
      "path": ".claude/agents/reviewer.md",
      "load": "on-demand",
      "bytes": 150,
      "tokens": 33,
      "descriptionTokens": 9,
      "descriptionLoad": "always"
    },
    {
      "path": ".cursor/agents/verifier.md",
      "load": "on-demand",
      "bytes": 109,
      "tokens": 25,
      "descriptionTokens": 6,
      "descriptionLoad": "always"
    },
    {
      "path": ".github/skills/ci/SKILL.md",
      "load": "on-demand",
      "bytes": 121,
      "tokens": 30,
      "descriptionTokens": 5,
      "descriptionLoad": "always"
    },
    { "path": ".opencode/skills/bare/SKILL.md", "load": "on-demand", "bytes": 58, "tokens": 15 },
    {
      "path": ".opencode/skills/release/SKILL.md",
      "load": "on-demand",
      "bytes": 107,
      "tokens": 24,
      "descriptionTokens": 5,
      "descriptionLoad": "always"
    },
    {
      "path": "apps/web/.claude/agents/web.md",
      "load": "on-demand",
      "bytes": 102,
      "tokens": 27,
      "descriptionTokens": 6,
      "descriptionLoad": "conditional"
    }
  ],
  "findings": [],
  "totals": { "alwaysLoadedTokens": 31, "conditionalTokens": 6, "onDemandTokens": 143 },
  "score": 100
}
```
