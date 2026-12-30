const { expect: check } = require('chai');
const { parse } = require('./subject');

test('renamed chai expect', () => {
  check(parse('1')).to.equal(1);
});
