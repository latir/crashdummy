<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/crashdummy-mark-dark.svg">
    <img src="assets/crashdummy-mark.svg" alt="crashdummy logo: a waving crash test dummy" width="160">
  </picture>
</p>

# crashdummy

**Crashes your code on purpose and checks whether your tests notice.**

crashdummy is a fast, deterministic CLI that scores the quality of new and changed JS/TS tests out of 100, and fails changes that weaken a test suite. It is aimed at AI-written tests, but scores any test the same way.

> **Status: early development.** The static checks (tier 0) work: scoring, integrity gates and the `pretty`, `agent` and `json` formats. Coverage, mutation, the baseline and the agent adapters are not built yet.

```bash
npx crashdummy                       # tests changed since the merge-base with origin/HEAD
npx crashdummy --files a.test.ts     # or an explicit list
npx crashdummy --format agent        # short, plain text for a coding agent
npx crashdummy explain <rule>        # what a rule catches and how to fix it
```

See [scoring, verdicts and output](docs/scoring.md).

## Why

AI agents write tests that pass but prove little: they assert on the mock they just set up, check only that something is defined, or get to green by removing, skipping or loosening tests. Coverage can't see this. crashdummy can.

- **A score out of 100 per test file**, with the reason behind every point lost. No letter grades.
- **Integrity gates** that fail a change regardless of score: removed tests, new `.skip` / `.only`, loosened matchers, raised timeouts, new suppressions.
- **A per-file baseline** so suite quality can be tracked and ratcheted over time.
- **Compact output for coding agents**, so weak tests get fixed before a human reviews them.

## Name

A crash test dummy is crashed on purpose to see whether the safety systems work. crashdummy does the same to your code (mutation testing, in later tiers) and checks whether your tests notice.

## Principles

- **Fast by default.** The static tier targets under 300 ms for a typical change, so it can run after every agent edit.
- **Deterministic.** No LLM calls. Every result is reproducible from the code alone.
- **Agnostic.** The core knows nothing about git, CI or any agent harness. Adapters plug those in.
- **Explainable.** Every lost point maps to a finding with a file, line and fix hint.

## Roadmap

| Milestone | What ships                                                                                                                            |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| M1        | Tier 0: static analysis and integrity gates for Vitest and Jest, `git` and `files` change sources, `pretty` / `agent` / `json` output |
| M2–M5     | Baselines and ratcheting, agent hooks and adapters, coverage (tier 1), mutation testing (tier 2)                                      |

See the full design in [docs/technical-plan.md](docs/technical-plan.md).

## crashdummy docs

This repo also holds **crashdummy docs** (`@crashdummy/docs`, command `crashdummy-docs`), a separate tool for the files coding agents read: `AGENTS.md`, `CLAUDE.md`, Claude, Cursor and Windsurf rules, skills and Copilot instructions. It reports stale references, duplicated rules and what each file costs in context, as a score out of 100. It only reports, never edits. See [packages/docs/README.md](packages/docs/README.md).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Adding support for a matcher is a small, data-only change, and you can add your own matchers in config without waiting for a release: see [docs/matchers.md](docs/matchers.md).

## License

[MIT](LICENSE)
