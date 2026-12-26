# Report only: never write, never fail on findings

crashdummy docs reads agent files and prints a report; it never creates, edits or deletes a file, and exits 0 whenever a report prints, findings or not. The agent-run audits it replaces can delete files and are not repeatable, and agent text is a judgement call where a human should decide what goes. crashdummy itself is a gate (exit 1 on fail), so this is a deliberate difference: v0 heuristics are not yet trusted enough to turn CI red. An opt-in `--fail-under <score>` may come after dogfooding proves precision; "never writes" does not change.

Since CD-23, `record` and `import` write a usage log outside the repository ([ADR 0007](0007-usage-log.md)). The audit still writes nothing.
