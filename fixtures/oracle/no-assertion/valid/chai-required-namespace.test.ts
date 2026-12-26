const chai = require('chai');
const { parse } = require('./subject');

const expect = chai.expect;

test('chai namespace from require', () => {
  expect(parse('1')).to.equal(1);
});
