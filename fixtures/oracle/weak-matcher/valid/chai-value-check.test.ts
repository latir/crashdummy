import { expect } from 'chai';
import { describe, it } from 'mocha';
import { Service } from './subject.js';

// one real check makes the existence check a guard
describe('service', () => {
  it('builds a service', () => {
    const service = new Service({ retries: 2 });
    expect(service).to.exist;
    expect(service.retries).to.equal(2);
  });
});
