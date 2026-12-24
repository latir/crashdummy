---
'crashdummy': minor
---

`integrity/assertions-dropped` is now on by default (91% precision over 45 labelled findings). It no longer reports a test that only lost exact copies of a check it still has, and helpers in the same file are now followed up to three levels deep (a helper, the helpers it calls, and theirs) instead of one, for this rule and for `oracle/no-assertion`.
