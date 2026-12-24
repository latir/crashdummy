import { expect } from 'chai';
import { it } from 'mocha';
import { counter } from './counter.js';

// both value checks are still there, on their own properties
it('counts', () => {
  expect(counter()).to.have.property('total').that.equals(5);
  expect(counter()).to.have.property('count').that.equals(2);
});
