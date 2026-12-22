import { expect } from 'chai';
import { describe, it } from 'mocha';
import { load, settings } from './subject.js';

describe('chai without a matcher', () => {
  // a chain that never reaches a matcher checks nothing
  // expect: oracle/no-assertion
  it('only starts a chain', () => {
    expect(load()).to.be;
  });

  // a property read that is not an assertion
  // expect: oracle/no-assertion
  it('reads a flag', () => {
    const on = settings.enabled;
    load(on);
  });
});
