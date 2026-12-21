# Intent: crashdummy docs

- **Author:** Latir Cole-Etti
- **Status:** proposed
- **Linear:** CD-22 (v0), project "crashdummy docs"
- **Next:** [spec.md](spec.md)

## Problem

Most repos now carry a pile of agent-facing text: AGENTS.md, CLAUDE.md, cursor rules, Copilot instructions, skills. Some of it loads into the agent's context on every run. Much of it restates the code, goes stale when the code moves, is copied between tools' files, or could be a lint, type or test instead. It costs context and money on every run, and stale or contradictory instructions can make agents worse.

Today the fix is a one-shot agent audit (for example poteto's audit prompt). That run is expensive, gives different answers each time, and can delete files.

## Proposed outcome

**End goal.** A deterministic, local tool that tells a team which of its agent-facing text earns its context cost, and which is stale, duplicated, unread, or better expressed as code. It never changes a file. A human decides.

It gets there in layers:

1. **v0 (this intent):** inventory, staleness, duplication, and a context-efficiency score.
2. **Usage:** which files agents actually open, from a privacy-safe access log (CD-23), so "never read" becomes a finding.
3. **Recommendations:** "this rule restates a lint, a type or a test: convert it."
4. **Opt-in CI drift gate,** once the findings have proven precise.

**v0 is done when** it runs on the crashdummy repo and two or three open source repos with agent-facing text, and:

- every finding is a true positive (nothing valid is flagged),
- a run takes under 300 ms,
- acting on the crashdummy repo's own report lowers its always-loaded tokens and raises its score.

## Affected users and systems

- **Primary:** a developer running an audit in a terminal (`pretty` format).
- **Secondary:** a coding agent reading the `agent` format before it edits instructions.
- **Later:** CI on pull requests, after dogfooding.
- **Systems:** a new package, `packages/docs`, published as `@crashdummy/docs` with the command `crashdummy-docs` (names decided in CD-25, see spec §1), in the crashdummy monorepo. It shares internals with crashdummy through a core package (CD-26), never through the tests product.

## Constraints

- **Never writes or deletes.** It reads and reports.
- **Deterministic.** No LLM calls. The same input gives the same bytes out.
- **Local-only.** No network calls.
- **Works without git.** Git is optional enrichment.
- **Harness-agnostic.** Covers many agent tools' formats; adding one is data, not code.
- **Same budgets as crashdummy:** at most 5 production dependencies, under 300 ms, plain JSON config, `oxc-parser` as the only parser, integer scores out of 100.

## Open questions

None blocking v0. Settled in the design session and recorded in [spec.md](spec.md) and [adr/](adr/). Known risks are listed under "Concerns" in the spec.
