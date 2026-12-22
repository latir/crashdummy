import { expect } from 'chai';
import { it } from 'mocha';
import { parse } from './parse.js';

it('parses', () => {
  expect(parse('1')).to.equal(1);
});
