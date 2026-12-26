---
'crashdummy': patch
---

Fewer false `oracle/weak-matcher` warnings. It now reads riteway's `assert({ actual, expected })` as a deep equality check, treats `expect(x).toBeFalsy()` as an absence check, and leaves alone a lookup kept in a variable when every value it holds can come back empty (`const region = screen.getByRole('region')`, `let el = document.querySelector(...)`). It also recognises a variable that only ever holds yes-or-no values (`let saw = false; ... saw = true`, `.catch(() => false)`, `errors.filter(fn).length`), and the generated smoke titles `should create` and `should be defined`. A title that says something is exported (`exports the api`) is an existence claim too.
