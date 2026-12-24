---
'@crashdummy/docs': patch
---

Finds subagent definitions (`.claude/agents/`, `.cursor/agents/`) and Copilot and OpenCode skill folders (`.github/skills/`, `.opencode/skills/`), and counts the descriptions each tool keeps in context. OpenCode skills may also be Markdown files directly in `.opencode/skills/` or sit in grouping folders; hidden ones, `venv` and `__pycache__` are skipped, a `SKILL.md` directly in `.opencode/skills/` makes it one skill, and of two OpenCode skills with the same ID only the one OpenCode keeps is counted. A Copilot or OpenCode skill without a `description` is not counted as listed. A blank `description` is treated as missing everywhere, so the dead-token count measures the first paragraph that stands in for it.
