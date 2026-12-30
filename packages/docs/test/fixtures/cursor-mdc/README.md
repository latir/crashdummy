# cursor-mdc

An always-applied Cursor rule points at repo files with `mdc:` links, as trigger.dev's rules do (`[repo.md](mdc:ai/references/repo.md)`). In a file a Cursor registry entry matches, an `mdc:` link target is a repo path read from the report root, not from the rule's directory (spec §3).

| File                     | Link                                          | Result                                                                                                       |
| ------------------------ | --------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `.cursor/rules/repo.mdc` | `mdc:docs/repo.md` (line 6)                   | `docs/repo.md` is an agent file, on demand, with the rule's harness                                         |
| `.cursor/rules/repo.mdc` | `mdc:src/index.ts` (line 7)                   | exists; not an agent file (only `.md` targets are, as for other links)                                      |
| `.cursor/rules/repo.mdc` | `mdc:docs/setup.md` (line 8)                  | missing: one `stale/missing-path`                                                                            |
| `AGENTS.md`              | `mdc:docs/layout.md` (line 4)                 | not read: only Cursor rule files read `mdc:` links, so here it is a URL, neither followed nor checked        |

From the rule's directory, `docs/repo.md` would be `.cursor/rules/docs/repo.md`, which does not exist: finding the file shows the target is read from the root.

Cursor's docs say a file a rule references is not inlined into the prompt: the agent reads it with its tools when it needs it (spec §3). So a linked file is on demand, as every linked file.

Score: the rule (~73) and `AGENTS.md` (~44) are always loaded, 117 tokens. Line 8 of the rule (55 characters) is stale: 17 dead tokens. Live share 100 / 117, so the score is 85. `docs/repo.md` (~24) is on demand.

## Expected

```json
{
  "files": [
    { "path": ".cursor/rules/repo.mdc", "load": "always", "tokens": 73 },
    { "path": "AGENTS.md", "load": "always", "tokens": 44 },
    { "path": "docs/repo.md", "load": "on-demand", "tokens": 24 }
  ],
  "findings": [
    {
      "rule": "stale/missing-path",
      "file": ".cursor/rules/repo.mdc",
      "line": 8,
      "text": "mdc:docs/setup.md"
    }
  ],
  "totals": { "alwaysLoadedTokens": 117, "conditionalTokens": 0, "onDemandTokens": 24 },
  "score": 85
}
```
