---
'crashdummy': patch
---

`integrity/assertions-dropped` no longer reports a test that only lost exact copies of a check it still has (three identical `expect(screen.getByText('1')).toBeInTheDocument()` becoming one check).
