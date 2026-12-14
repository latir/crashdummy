# stale

`AGENTS.md` mentions a missing file, a missing `package.json` script and a missing exported symbol, each next to a valid one.

| Line | Reference                   | Valid?                                                                  |
| ---- | --------------------------- | ----------------------------------------------------------------------- |
| 3    | script `pnpm test`          | yes                                                                     |
| 4    | script `pnpm lint`          | no: `package.json` has no `lint` script                                 |
| 5    | path `src/index.ts`         | yes                                                                     |
| 6    | path `src/loader.ts`        | no: the file does not exist                                             |
| 7    | symbol `parseConfig`        | yes: exported by `src/index.ts`                                         |
| 8    | symbol `loadConfig`         | no: nothing has it, and it is a near miss of the exported `parseConfig` |
| 9    | link `docs/architecture.md` | yes                                                                     |

`docs/architecture.md` is an agent file too: a relative markdown link to a `.md` file makes its target on-demand.

Exactly three findings, none for the valid references. Precision matters more than recall: a valid reference must never be flagged.

Score (spec §8): `AGENTS.md` is the only always-loaded file, 294 characters, ~74 tokens. Its dead text is the three stale lines with their line breaks, merged per file: lines 4, 6 and 8, 32 + 38 + 39 = 109 characters, so dead tokens = round(74 × 109 / 294) = round(27.4) = 27, and the score is round(100 × (74 − 27) / 74) = round(63.5) = 64. Each finding's own `deadTokens` is 8, 10 and 10; they are not summed (28 would overcount by rounding).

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
  "score": 64
}
```
