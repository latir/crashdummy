# Score is the live share of always-loaded tokens

The score is `round(100 × live / alwaysLoaded)`: stale lines and every always-loaded duplicate copy after the first are dead, and it is null when nothing is always loaded. Only always-loaded tokens count because they are paid on every run whatever the agent does; conditional and on-demand tokens are reported next to the score but do not move it. The score never rewards the number of files, sections or findings, so a repo cannot raise it by adding text, only by removing dead text.

## Consequences

Usage data (CD-23) will later make "never opened" text dead too; it extends this formula, it does not replace it.
