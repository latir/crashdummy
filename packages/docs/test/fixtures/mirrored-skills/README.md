# mirrored-skills

A repo that mirrors skills across harness folders, as PackmindHub/packmind does: the `release` skill is kept three times, in `.claude/skills/`, `.cursor/skills/` and `.agents/skills/`. The copies' bodies are the same; the `.cursor` copy's frontmatter has one extra key, which is never compared (spec §7).

| Files                                                | Shared                  | Findings                                                                           |
| ---------------------------------------------------- | ----------------------- | ---------------------------------------------------------------------------------- |
| `release` in `.claude`, `.cursor`, `.agents`         | all 3 compared sections | one per copy (3), each at its first section and related to the first other by path |
| `.claude/skills/testing` and `.claude/skills/review` | 2 of their 3 sections   | per section (4): neither is a whole copy                                           |
| `commits` in `.claude` and `.cursor`                 | its one section         | per section (2): a single-section file keeps its section finding and heading       |

So 9 findings, where one finding per section per copy would give 13.

Skills are on demand, so no copy is dead (spec §7): score 100. The always-loaded tokens are the seven skill descriptions.

## Expected

```json
{
  "files": [
    { "path": ".agents/skills/release/SKILL.md", "load": "on-demand" },
    { "path": ".claude/skills/commits/SKILL.md", "load": "on-demand" },
    { "path": ".claude/skills/release/SKILL.md", "load": "on-demand" },
    { "path": ".claude/skills/review/SKILL.md", "load": "on-demand" },
    { "path": ".claude/skills/testing/SKILL.md", "load": "on-demand" },
    { "path": ".cursor/skills/commits/SKILL.md", "load": "on-demand" },
    { "path": ".cursor/skills/release/SKILL.md", "load": "on-demand" }
  ],
  "findings": [
    {
      "rule": "duplicate/section",
      "file": ".agents/skills/release/SKILL.md",
      "line": 8,
      "text": "## Prepare"
    },
    {
      "rule": "duplicate/section",
      "file": ".claude/skills/commits/SKILL.md",
      "line": 6,
      "text": "# Commits"
    },
    {
      "rule": "duplicate/section",
      "file": ".claude/skills/release/SKILL.md",
      "line": 8,
      "text": "## Prepare"
    },
    {
      "rule": "duplicate/section",
      "file": ".claude/skills/review/SKILL.md",
      "line": 8,
      "text": "## Fixtures"
    },
    {
      "rule": "duplicate/section",
      "file": ".claude/skills/review/SKILL.md",
      "line": 13,
      "text": "## Running"
    },
    {
      "rule": "duplicate/section",
      "file": ".claude/skills/testing/SKILL.md",
      "line": 8,
      "text": "## Fixtures"
    },
    {
      "rule": "duplicate/section",
      "file": ".claude/skills/testing/SKILL.md",
      "line": 13,
      "text": "## Running"
    },
    {
      "rule": "duplicate/section",
      "file": ".cursor/skills/commits/SKILL.md",
      "line": 6,
      "text": "# Commits"
    },
    {
      "rule": "duplicate/section",
      "file": ".cursor/skills/release/SKILL.md",
      "line": 9,
      "text": "## Prepare"
    }
  ],
  "totals": { "alwaysLoadedTokens": 120, "conditionalTokens": 0, "onDemandTokens": 888 },
  "score": 100
}
```
