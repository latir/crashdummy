---
'crashdummy': minor
---

Recognise Chai assertions (`expect(x).to.equal(1)`, `expect(x).to.be.true`, `x.should.equal(1)`, sinon-chai and chai-as-promised properties) and the AWS CDK's template assertions, so tests written with them are no longer reported as having no assertions. Chai matchers are scored like their Jest counterparts. Browser waits that name their target (`page.waitForURL(...)`, `locator.waitFor()`, `page.waitForResponse(...)`) also count as assertions; fixed sleeps and `waitForLoadState` do not.
