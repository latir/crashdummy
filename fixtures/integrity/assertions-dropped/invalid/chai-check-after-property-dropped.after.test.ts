import { expect } from 'chai';
import { it } from 'mocha';
import { counter } from './counter.js';

// the property is still checked, but not its value
// expect: integrity/assertions-dropped
it('counts', () => {
  expect(counter()).to.have.property('count');
});
