# Usage: a hook writes a log outside the repository; the tool never opens a conversation

"Never opened" is the most useful finding the report cannot make from the files alone (CD-23). Recording it means writing something, which [ADR 0001](0001-report-only.md) ruled out. The promise is now **never changes your repository**: the audit still writes nothing, and only `record` and `import` write, to one log per repository in the user's cache directory. A log that would land inside the repository is refused.

Recording is a Claude Code hook that runs before a read or a call, so it is handed the request (a path or a name), not the result. A typed `/name` needs a second hook, which is handed what was typed; only the command name is read. A line holds a path the audit itself found, the date and the agent tool, so nothing else can be stored.

History comes from an optional script the user runs and can read. It is not part of the package.

Usage comes from one machine. It therefore never changes the score, findings or totals: `--usage` adds a second score, which also counts unused skill, command and subagent descriptions as dead, once there are 14 days of history. It never advises deleting.

## Considered Options

- **The tool reads Claude Code's session files** (an import adapter in the package, the first design): a report on day one, but it asks users to trust a tool with whole conversations, code and secrets. Rejected.
- **A separate package for recording:** keeps "never writes" literal, at the cost of a second install and release.
- **Usage changes the score** (as [ADR 0003](0003-score.md) expected): the score would differ between teammates and CI. It is a second number instead.

## Consequences

- A new report starts with no history unless the script is run.
- Other agent tools are not recorded, so their files are not judged. Cursor is next, then Codex.
- Reads through a shell command are not seen, and opening a file to edit it counts as use.
