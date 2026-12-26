# @crashdummy/docs

## 0.1.0

### Minor Changes

- 2edf594: First release of `@crashdummy/docs`: run `npx @crashdummy/docs` to audit your agent instruction files (`AGENTS.md`, `CLAUDE.md`, rules, skills) for stale references, duplicated rules and their context cost.

### Patch Changes

- bfc66ac: Finds subagent definitions (`.claude/agents/`, `.cursor/agents/`) and Copilot and OpenCode skill folders (`.github/skills/`, `.opencode/skills/`), and counts the descriptions each tool keeps in context. OpenCode skills may also be Markdown files directly in `.opencode/skills/` or sit in grouping folders; hidden ones, `venv` and `__pycache__` are skipped, a `SKILL.md` directly in `.opencode/skills/` makes it one skill, and of two OpenCode skills with the same ID only the one OpenCode keeps is counted. A Copilot or OpenCode skill without a `description` is not counted as listed. A blank `description` is treated as missing everywhere, so the dead-token count measures the first paragraph that stands in for it.
- e21cbfe: Finds more agent files: Cursor skills (`.cursor/skills/`, `.agents/skills/`), Claude commands (`.claude/commands/`) and `.claude/rules/` folders below the repo root. Paths the text itself says to create, says may not exist, or gives as examples (`(or create it)`, `(if it exists)`, `e.g.`) are no longer reported as stale, and neither are code names it says to create or gives as examples. A directory ignored only by a `dir/` pattern in `.gitignore` is no longer reported as missing.
- f7af3d2: A file copied whole into another agent folder (for example the same skill in `.claude/skills`, `.cursor/skills` and `.agents/skills`) is now reported once per copy instead of once per section. Scores and dead tokens do not change. The agent format advises deleting a copied file only when every tool that loads it already reads each of its sections elsewhere (json: `removable: true`); a copy with a live section is kept and linked instead. A whole copy's json finding lists its dead sections as `deadLines`.
