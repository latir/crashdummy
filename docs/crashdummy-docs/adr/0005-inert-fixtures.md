# Fixture files are committed with a .fixture suffix

The fixture repos contain real AGENTS.md, CLAUDE.md, cursor rules and skills. Committed under their real names inside this repo, agents and editors working here would load them as instructions. So every fixture file except its README carries a `.fixture` suffix, and tests copy a fixture to a temp directory and strip the suffix before running the tool. The tool also skips `*.fixture` files and `fixtures/` directories, so it can audit this repo without reporting its own test data.

## Considered Options

- **A separate fixtures repo** (submodule or fetched): needs network or adds submodule friction; rejected.
- **Generate fixtures from code at test time:** hides them from readers; the CD-27 ticket wants fixtures readable at a glance.
