import { expect } from 'chai';
import { it } from 'mocha';
import { counter } from './counter.js';

it('counts', () => {
  expect(counter()).to.have.property('count').that.equals(2);
});
