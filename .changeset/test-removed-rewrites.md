---
'crashdummy': patch
---

Fewer false `integrity/test-removed` failures. A test is no longer reported as removed when it was renamed and rewritten (a reworded title, or the same checks with new expected values), or when it only checked that something exists and a stronger test using the same thing replaced it.
