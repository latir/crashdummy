---
'@crashdummy/docs': patch
---

Finds more agent files: Cursor skills (`.cursor/skills/`, `.agents/skills/`), Claude commands (`.claude/commands/`) and `.claude/rules/` folders below the repo root. Paths the text itself says to create, says may not exist, or gives as examples (`(or create it)`, `(if it exists)`, `e.g.`) are no longer reported as stale, and neither are code names it says to create or gives as examples. A directory ignored only by a `dir/` pattern in `.gitignore` is no longer reported as missing.
