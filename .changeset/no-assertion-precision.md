---
'crashdummy': patch
---

Fewer false alarms from `oracle/no-assertion`. It now recognises `expect` taken from CommonJS `require('chai')` (destructured, renamed, or through the namespace), a handler handed to a call inside an options object, and a test that fails itself with a guarded `throw` (`if (r.total !== 3) throw ...`) or a local helper that only throws. It also leaves alone a test whose body has a comment saying it should not throw. A local function named `expect` is still reported.
