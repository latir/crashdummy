import chai from 'chai';
import { parse } from './subject';

const { expect } = chai;

test('chai default import, destructured', () => {
  expect(parse('1')).to.equal(1);
});
