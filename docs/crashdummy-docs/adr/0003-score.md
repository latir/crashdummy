# Score is the live share of always-loaded tokens

The score is `round(100 × live / alwaysLoaded)`: stale lines and every always-loaded duplicate copy after the first are dead, and it is null when nothing is always loaded. Only always-loaded tokens count because they are paid on every run whatever the agent does; conditional and on-demand tokens are reported next to the score but do not move it. The score never rewards the number of files, sections or findings. It is a ratio, so adding live text also raises it (20 dead of 100 scores 80; adding 100 live tokens scores 90): the score alone does not show growth. That is why `alwaysLoadedTokens` is reported next to it in every format, and the intent's outcome check requires the always-loaded total to fall, not only the score to rise.

## Consequences

Usage data (CD-23) makes "never opened" descriptions dead in a second score only, because usage comes from one machine ([ADR 0007](0007-usage-log.md)). This score does not change.
