---
'crashdummy': patch
---

Fewer false `integrity/test-removed` failures, and a closer `oracle/weak-matcher`. Tests declared through a local wrapper (`function slowTest(name, fn) { return test(name, fn) }`) are now read as tests, with the title and body each call passes, so moving tests into such a wrapper no longer reports them removed, and their assertions count. A test rewritten in place is recognised when its `describe` was renamed too. `oracle/weak-matcher` now reports a truthiness check on a property of a page query, such as `getByTestId('total').textContent`, which asks only whether some text exists.
