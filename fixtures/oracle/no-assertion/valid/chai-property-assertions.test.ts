import { expect } from 'chai';
import { describe, it } from 'mocha';
import { isReady, find, load, spy } from './subject.js';

// a chai assertion can be a property, not a call: it still checks
describe('chai property assertions', () => {
  it('is true', () => {
    expect(isReady()).to.be.true;
  });

  it('is null', () => {
    expect(find('x')).to.be.null;
  });

  it('was called once', () => {
    load();
    expect(spy).to.have.been.calledOnce;
  });

  it('rejects', async () => {
    await expect(load()).to.be.rejected;
  });

  it('returns it', () => {
    return expect(load()).to.be.fulfilled;
  });
});
