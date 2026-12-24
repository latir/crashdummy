import 'chai/register-should';
import { describe, it } from 'mocha';
import { parse } from './subject.js';

// chai's should style: the value is the object of `should`
describe('chai should', () => {
  it('equals', () => {
    parse('1').should.equal(1);
  });

  it('has a length', () => {
    parse('[1, 2]').should.have.lengthOf(2);
  });
});
