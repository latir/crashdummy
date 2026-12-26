const expect = require('chai').expect;
const { parse } = require('./subject');

test('chai member from require', () => {
  expect(parse('1')).to.equal(1);
});
