---
'crashdummy': patch
---

Fewer false integrity failures. `integrity/matcher-weakened` only compares assertions on the same value, so swapping a check on one value for a looser check on another no longer fails. `integrity/assertions-dropped` no longer fails when a dropped assertion moved into another test of the file, or when several checks on a value became one check on it that is at least as strong. Two checks are only the same when their value and matcher arguments match as code, a check moved into a skipped test still counts as dropped, and checks with no recorded value (`expect.poll`, supertest's `.expect`) are never matched to each other.
