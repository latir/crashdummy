---
'crashdummy': patch
---

Fewer false `oracle/weak-matcher` warnings. It no longer reports asking whether a call gave something back (`expect(find(x)).toBeDefined()`, `await expect(save()).resolves.toBeDefined()`), tests whose title says existence is the point (`includes all expected keys`) or that they are smoke tests, or `assert.ok` on a name that reads as a yes or no (`ok`, `stub.calledOnceWith(...)`). `oracle/no-assertion` now reads the whole title of a test that is not inside a `describe`, so a smoke title such as `gracefully ignores bad input` is recognised there too.
