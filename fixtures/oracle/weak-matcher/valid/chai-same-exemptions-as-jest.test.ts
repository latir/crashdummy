import { expect } from 'chai';
import { describe, it } from 'mocha';
import { find, isReady } from './subject.js';

// chai's `ok` and `exist` get the same exemptions as `toBeTruthy` and `toBeDefined`
describe('chai exemptions', () => {
  it('is ready', () => {
    expect(isReady()).to.be.ok;
  });

  it('finds the keyboard', () => {
    expect(find('keyboard')).to.exist;
  });
});
