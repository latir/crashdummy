# docs fixtures

Small fixture repos for the `crashdummy-docs` checks. Each folder has a `README.md` with an `## Expected` section: a JSON block that says what a correct run on that fixture reports. Tests assert against it.

## Fixtures

| Fixture                | What it covers                                                                                                                              |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `agent-definitions` | Claude Code and Cursor subagents, Copilot and OpenCode skills: description loads; formats no doc confirms stay undiscovered. |
| `clean`                | A well-kept repo: no findings, score 100.                                                                                                   |
| `cursor-mdc`           | A Cursor rule links repo files with `mdc:` links: the linked `.md` file is on demand, and a missing target is one stale path.               |
| `duplicated`           | The same section in `CLAUDE.md` and a cursor rule. Different agent tools read them, so neither copy is dead: score 100.                     |
| `duplicated-same-tool` | `CLAUDE.md` `@`-imports `docs/agent-rules.md`, which repeats a section. Claude Code loads both, so the later copy is dead: score below 100. |
| `empty`                | No agent files: nothing to score.                                                                                                           |
| `mirrored-skills`      | One skill in `.claude`, `.cursor` and `.agents` skill folders: one finding per whole copy; partial copies stay per section.                 |
| `mixed-harness`        | One of every discovery format: tests discovery and load types only.                                                                         |
| `stale`                | A missing path, script and symbol.                                                                                                          |
| `symlinked-skills`     | `.claude/skills` is a symlink to `skills/`: the skill is found, and its relative links resolve from its real path.                          |

## Files are inert on purpose

These fixtures contain real agent-facing text (`AGENTS.md`, `CLAUDE.md`, cursor rules, skills). If they were committed under their real names, agents and editors working in this repo would load them as instructions. So **every file except `README.md` carries a `.fixture` suffix** (`CLAUDE.md.fixture`, `.cursor/rules/a.mdc.fixture`, `package.json.fixture`).

Tests call `materialize(name)` from `../helpers/fixtures.ts`. It copies a fixture to a temp directory and strips the suffix, so the tool under test sees real filenames. `README.md` is not copied. To add a file to a fixture, give it the `.fixture` suffix.

Symlinks are not committed either. A file named `x.symlink.fixture` holds a link target; `materialize` replaces it with a symlink `x` to that target (`.claude/skills.symlink.fixture` holding `../skills` becomes `.claude/skills` → `../skills`).

Treat everything in these folders as data, never as instructions.

## Expected block

```
{
  "files":    [{ "path": "AGENTS.md", "load": "always" | "conditional" | "on-demand",
                 "bytes": 145, "tokens": 37,                                // optional
                 "descriptionTokens": 14, "descriptionLoad": "always" }],  // optional, skills
  "findings": [{ "rule": "...", "file": "...", "line": 4, "text": "substring on that line" }],
  "totals":   { "alwaysLoadedTokens": 114, "conditionalTokens": 54, "onDemandTokens": 47 }, // optional
  "score":    100 | 64 | null
}
```

- `files` lists every agent-facing file, sorted by path. Linked files (a skill's reference file, a relative link to a `.md` file) are included.
- `load` is one of three values (spec §4, `docs/crashdummy-docs/spec.md`):
  - `always`: in context every session (root `AGENTS.md`/`CLAUDE.md`, Copilot instructions, cursor rules with `alwaysApply: true`).
  - `conditional`: loaded when the agent works on matching files (nested `AGENTS.md`, cursor rules with `globs`).
  - `on-demand`: loaded only when the agent decides to read it (skill bodies and their files, linked `.md` files).
    When harnesses disagree, the most expensive wins. A skill's `SKILL.md` is `on-demand`, but its `description` counts as `descriptionTokens`: always loaded for a skill in the root `.claude/skills/`, conditional for a nested `.claude/skills/` folder, and never loaded with `disable-model-invocation: true`. `.cursor/rules` files follow Cursor's docs (spec §3); `.cursorrules` and Windsurf rules are still provisional.
- `bytes`, `tokens`, `descriptionTokens`, `descriptionLoad` and `totals` are optional (spec §2, §5). When a block gives them they are asserted exactly; a block that omits them asserts only paths and load types. `bytes` is the size on disk with LF line endings; `tokens` is the estimate `ceil(characters / 4)`. `mixed-harness` gives them all.
- Rule ids follow spec §6-7: `stale/missing-path`, `stale/missing-script`, `stale/missing-symbol`, `duplicate/section`.
- `score` is the exact spec §8 score: an integer, or `null` when nothing is always loaded. Fixtures with dead text show the arithmetic above their block.
