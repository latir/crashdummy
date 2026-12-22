import { expect } from 'chai';
import { describe, it } from 'mocha';
import { parse, run, load } from './subject.js';

// chai's language chains (`to`, `be`, `deep`, `have`) lead to the matcher, which is the check
describe('chai expect', () => {
  it('equals', () => {
    expect(parse('1')).to.equal(1);
  });

  it('deep equals', () => {
    expect(parse('[1]')).to.deep.equal([1]);
  });

  it('throws', () => {
    expect(() => run()).to.throw('boom');
  });

  it('is negated', () => {
    expect(parse('2')).to.not.equal(1);
  });

  it('awaits a promise', async () => {
    await expect(load()).to.eventually.have.lengthOf(2);
  });
});
