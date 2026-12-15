# symlinked-skills

The skills live in `skills/`, and `.claude/skills` is a symlink to it, as in vercel/ai and getsentry/sentry-javascript. The symlink is not committed: `.claude/skills.symlink.fixture` holds its target (`../skills`), and `materialize` makes the link at test time.

Discovery follows the symlinked folder because its real path is inside the root (spec §3). So the `lint` skill is found at `.claude/skills/lint/SKILL.md`, and its description is always loaded. `skills/lint/SKILL.md`, the same file by its real path, is not an agent file: Claude Code only reads skills under `.claude/skills/`.

Relative references resolve from the file's real path, as the file system does:

| File                                          | Reference                           | Resolves to                                                                                                        |
| --------------------------------------------- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `.claude/skills/lint/SKILL.md`                | link `references/checklist.md`      | `.claude/skills/lint/references/checklist.md` (the path next to the link is the same real file, so it is kept)     |
| `.claude/skills/lint/SKILL.md`                | link and span `../../docs/style.md` | `docs/style.md` (from `skills/lint/`; from `.claude/skills/lint/` it would be the missing `.claude/docs/style.md`) |
| `.claude/skills/lint/references/checklist.md` | link `../../../docs/style.md`       | `docs/style.md`                                                                                                    |
| both                                          | script `pnpm run lint`              | the root `package.json`                                                                                            |

No findings: every reference exists. Score 100.

Totals: `CLAUDE.md` (~28) and the skill description (~19) are always loaded, 47 tokens. The skill body (~60), its checklist (~30) and `docs/style.md` (~19) are on demand, 109 tokens.

## Expected

```json
{
  "files": [
    {
      "path": ".claude/skills/lint/SKILL.md",
      "load": "on-demand",
      "tokens": 79,
      "descriptionTokens": 19,
      "descriptionLoad": "always"
    },
    { "path": ".claude/skills/lint/references/checklist.md", "load": "on-demand", "tokens": 30 },
    { "path": "CLAUDE.md", "load": "always", "tokens": 28 },
    { "path": "docs/style.md", "load": "on-demand", "tokens": 19 }
  ],
  "findings": [],
  "totals": { "alwaysLoadedTokens": 47, "conditionalTokens": 0, "onDemandTokens": 109 },
  "score": 100
}
```
