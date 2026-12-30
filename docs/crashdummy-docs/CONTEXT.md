# crashdummy docs

crashdummy docs audits the text that coding agents read from a repo, and reports what it costs and what no longer holds. This glossary is its language.

## Language

### Files and tools

**Agent file**:
A text file in a repo that an agent tool reads as instructions or reference: AGENTS.md, CLAUDE.md, a cursor rule, a skill, or a doc one of those links or imports.
_Avoid_: doc, instruction file, memory, prompt file

**Harness**:
An agent tool together with its convention for finding and loading agent files (Claude Code, Cursor, Copilot, Gemini CLI, Windsurf, the AGENTS.md convention).
_Avoid_: agent, tool, IDE

**Agent tool**:
The product that reads agent files: Claude Code, the AGENTS.md readers (Codex and others), Cursor, Copilot, Gemini CLI, Windsurf. One agent tool can have several harness registry entries (Claude Code reads CLAUDE.md, rules and skills). A duplicate copy is dead only when one agent tool loads an earlier copy too.
_Avoid_: harness (a harness is one loading convention), product

**Harness registry**:
The data that says, per harness, which paths are agent files and how each is loaded.
_Avoid_: config, globs

**Alias**:
One of several paths that reach the same real file through a symlink (`CLAUDE.md` → `AGENTS.md`, or a skill behind a symlinked `.claude/skills` folder). Aliases are one file: counted once in the totals, never duplicates of each other.
_Avoid_: copy, duplicate

**Supported subset**:
The Markdown and YAML that crashdummy docs reads in agent files, listed exactly in the spec. Anything outside it is read as plain text or as absent, never as an error.
_Avoid_: grammar, dialect, flavour

**Skill**:
A folder with a SKILL.md whose short description the agent can see without using the skill, and whose body and other files are read only when the skill is used.

### Loading and cost

**Load type**:
When an agent file's text enters the agent's context: always, conditional, or on-demand.

**Always-loaded**:
Read into context on every session, whatever the agent is doing. The headline cost.
_Avoid_: global, root

**Conditional**:
Read into context only when the agent works in a matching part of the repo (a subtree, or files matching a glob).
_Avoid_: scoped, auto-attached

**On-demand**:
Read into context only when the agent or user chooses to open it (a skill body, a linked doc, a manual rule).
_Avoid_: lazy, optional

**Tokens**:
An estimate of the context an agent file's text takes up, as a range across model families. Always an estimate, never a model's exact count.

**Live tokens**:
Always-loaded tokens that are neither stale nor a dead duplicate copy.

**Dead tokens**:
Always-loaded tokens that are stale or a duplicate copy that one agent tool already loads elsewhere: context paid for with no value.

### Findings

**Finding**:
One reported problem in an agent file, with a rule, a file and usually a line.

**Stale reference**:
A path, package script or exported symbol mentioned in an agent file that does not exist in the repo.
_Avoid_: broken link, dead link

**Duplicate**:
A section that says the same thing as a section in a different agent file, allowing for small wording differences.
_Avoid_: copy, repeat

**Score**:
The share of always-loaded tokens that are live, as an integer out of 100. Unknown when nothing is always loaded.
_Avoid_: grade, health

### Verification

**Fixture repo**:
A small, committed example repo with a README stating exactly what a run on it must report.

**Dogfood verdict**:
A human's recorded judgement on one finding from a real repo: true positive or false positive.
