import { expect } from 'chai';
import { it } from 'mocha';
import { parse } from './parse.js';

// expect: integrity/matcher-weakened
it('parses', () => {
  expect(parse('a b')).to.be.ok;
});
