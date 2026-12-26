---
'crashdummy': patch
---

Fewer false `oracle/weak-matcher` warnings. It no longer reports asking whether a call gave something back (`expect(find(x)).toBeDefined()`, `await expect(save()).resolves.toBeDefined()`), tests whose title says existence is the point (`includes all expected keys`) or that they are smoke tests, or `assert.ok` on a value that is a yes or no: an awaited `isVisible()`, a `.catch(() => false)` that is awaited, or `items.filter(fn).length` written inline. A `getBy*` only counts as a lookup that throws in Testing Library (not Playwright's `page.getByRole`), and `not.toBeFalsy()` on a lookup checks it like `toBeTruthy()`.

It also reports more where the old check was a guess. A name that reads as a yes or no no longer counts when the code shows its value (`const ok = true`, `const rejected = items.filter(fn)`), a `let` or `var` has no known value, and a riteway object whose `actual` is overwritten by a later spread or computed key is not read as a deep equality check. `oracle/no-assertion` now reads the whole title of a test that is not inside a `describe`, so a smoke title such as `gracefully ignores bad input` is recognised there too.
