# Three load types, most expensive wins across harnesses

Each agent file gets one load type: `always`, `conditional` (a subtree or glob match) or `on-demand`, and a skill counts as a description (always-loaded at the root, conditional in nested skill folders, not loaded when model invocation is disabled) plus an on-demand body. Two types (always / on-demand) hid the large class of nested and glob-scoped files that cost context only in part of a repo. Harnesses disagree about the same file (Claude Code skips AGENTS.md when a CLAUDE.md exists; Copilot always reads the nearest one), so the most expensive load across the harnesses that read a file wins, and the report lists which harnesses matched.

## Considered Options

- **Per-harness reports** (pick your tool): accurate for one tool, but the tool would no longer be harness-agnostic, and most repos serve several tools.
- **Cheapest load wins:** understates cost, which is the one error the tool must not make.
