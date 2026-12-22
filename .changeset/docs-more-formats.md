---
'@crashdummy/docs': patch
---

Finds more agent files: Cursor skills (`.cursor/skills/`, `.agents/skills/`), Claude commands (`.claude/commands/`) and `.claude/rules/` folders below the repo root. Paths and names the text itself says to create, says may not exist, or gives as examples (`(or create it)`, `(if it exists)`, `e.g.`) are no longer reported as stale, and a directory ignored only by a `dir/` pattern in `.gitignore` is no longer reported as missing.
