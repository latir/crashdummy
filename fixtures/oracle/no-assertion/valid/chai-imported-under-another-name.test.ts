import * as chai from 'chai';
import { expect as check } from 'chai';
import { describe, it } from 'mocha';
import { parse } from './subject.js';

// chai's expect under another name, or through the namespace, is still chai's expect
describe('parse', () => {
  it('named', () => {
    check(parse('1')).to.equal(1);
  });

  it('namespace', () => {
    chai.expect(parse('true')).to.be.true;
  });
});
