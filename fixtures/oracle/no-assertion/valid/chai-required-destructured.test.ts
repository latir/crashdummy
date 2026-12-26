const { describe, it } = require('mocha');
const { expect } = require('chai');
const { parse } = require('./subject');

describe('chai through CommonJS', () => {
  it('equals', () => {
    expect(parse('1')).to.equal(1);
  });
});
