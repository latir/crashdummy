import { expect } from 'chai';
import { it } from 'mocha';
import { parse } from './parse.js';

it('parses', () => {
  expect(parse('a b')).to.deep.equal(['a', 'b']);
});
