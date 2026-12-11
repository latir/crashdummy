---
'crashdummy': patch
---

Fewer false alarms, measured on 228 real tests labelled blind by three models. `oracle/no-assertion` recognises supertest `.expect(...)`, ava and tap `t.is(...)`, `sinon.assert.*` and `expect.element(...)`, and leaves alone a test whose title says nothing should throw. `oracle/weak-matcher` accepts a lookup of one specific thing on a page (`getByText`, `find`, `querySelector`) as the check. `oracle/interaction-only` reports only a test that stores a call's result and never reads it. `integrity/test-removed` no longer reports a test that was renamed and rewritten in place, matched by position and what it calls.
