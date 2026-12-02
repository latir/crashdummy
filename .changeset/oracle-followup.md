---
'crashdummy': patch
---

`oracle/no-assertion` follow-ups. A callback registered both as `test(...)` and `test.each(...)` keeps the context position of every form. The test context's `expect` is recognised when it is renamed (`({ expect: check }) => ...`) or reached through the context object (`ctx.expect(...)`). A function parameter that shadows `test` no longer makes the callback it registers a test body.
