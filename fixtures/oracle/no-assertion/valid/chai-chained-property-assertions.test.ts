import { expect } from 'chai';
import { it } from 'mocha';
import { isReady } from './subject.js';

// a property assertion that the chain goes on past still checks
it('is ready and not unset', () => {
  expect(isReady()).to.be.true.and.not.false;
});
