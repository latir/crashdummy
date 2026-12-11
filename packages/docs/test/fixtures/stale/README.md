# stale

`AGENTS.md` mentions a missing file, a missing `package.json` script and a missing exported symbol, each next to a valid one.

| Line | Reference | Valid? |
| --- | --- | --- |
| 3 | script `pnpm test` | yes |
| 4 | script `pnpm lint` | no: `package.json` has no `lint` script |
| 5 | path `src/index.ts` | yes |
| 6 | path `src/loader.ts` | no: the file does not exist |
| 7 | symbol `parseConfig` | yes: exported by `src/index.ts` |
| 8 | symbol `loadConfig` | no: nothing has it, and it is a near miss of the exported `parseConfig` |
| 9 | link `docs/architecture.md` | yes |

`docs/architecture.md` is an agent file too: a relative markdown link to a `.md` file makes its target on-demand.

Exactly three findings, none for the valid references. Precision matters more than recall: a valid reference must never be flagged.

## Expected

```json
{
  "files": [
    { "path": "AGENTS.md", "load": "always" },
    { "path": "docs/architecture.md", "load": "on-demand" }
  ],
  "findings": [
    { "rule": "stale/missing-script", "file": "AGENTS.md", "line": 4, "text": "pnpm lint" },
    { "rule": "stale/missing-path", "file": "AGENTS.md", "line": 6, "text": "src/loader.ts" },
    { "rule": "stale/missing-symbol", "file": "AGENTS.md", "line": 8, "text": "loadConfig" }
  ],
  "score": "below-100"
}
```
