# duplicated

The same "Testing" rules appear in `CLAUDE.md` and in an always-applied cursor rule, with small wording differences (for example "failing test first" and "failing test before the fix"). Both files also have unique sections (`Style`, `Commits`) that must not be flagged.

One finding per file involved, so two findings. Each points at the start of the duplicated section.

Neither copy is dead text: Cursor reads the rule and Claude Code reads `CLAUDE.md`, and no one agent tool loads both (spec §7), so the score is 100.

## Expected

```json
{
  "files": [
    { "path": ".cursor/rules/testing.mdc", "load": "always" },
    { "path": "CLAUDE.md", "load": "always" }
  ],
  "findings": [
    {
      "rule": "duplicate/section",
      "file": ".cursor/rules/testing.mdc",
      "line": 6,
      "text": "## Testing"
    },
    { "rule": "duplicate/section", "file": "CLAUDE.md", "line": 3, "text": "## Testing" }
  ],
  "score": 100
}
```
