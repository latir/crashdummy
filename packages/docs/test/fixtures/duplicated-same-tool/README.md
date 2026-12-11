# duplicated-same-tool

The root `CLAUDE.md` `@`-imports `docs/agent-rules.md`, and both have the same "Testing" rules, reworded sentence by sentence (the same two copies as the `duplicated` fixture). Each file also has a unique section (`Style`, `Commits`) that must not be flagged.

The import makes `docs/agent-rules.md` an always-loaded Claude Code file (spec §3, followed references: same load and harness as the importer). So one agent tool, Claude Code, loads both copies every session, and the later copy by path is dead text (spec §7). This is the fixture that exercises dead tokens and the score end to end; in `duplicated` no single tool loads both copies, so its score is 100.

Two findings, one per file, each at the start of its duplicated section and `related` to the other:

- `CLAUDE.md:5` sorts first, so it is the kept copy: `deadTokens` 0.
- `docs/agent-rules.md:7` is the dead copy. Its section is lines 7-11, 220 of the file's 325 characters, and the file is ~82 tokens, so `deadTokens` = round(82 × 220 / 325) = 56 (spec §8).

Score (spec §8): always-loaded tokens are 75 (`CLAUDE.md`) + 82 (`docs/agent-rules.md`) = 157, dead tokens 56, so round(100 × (157 − 56) / 157) = round(64.33) = 64.

## Expected

```json
{
  "files": [
    { "path": "CLAUDE.md", "load": "always" },
    { "path": "docs/agent-rules.md", "load": "always" }
  ],
  "findings": [
    { "rule": "duplicate/section", "file": "CLAUDE.md", "line": 5, "text": "## Testing" },
    { "rule": "duplicate/section", "file": "docs/agent-rules.md", "line": 7, "text": "## Testing" }
  ],
  "score": 64
}
```
