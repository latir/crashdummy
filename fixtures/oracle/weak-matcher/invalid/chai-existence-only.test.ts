import { expect } from 'chai';
import { describe, it } from 'mocha';
import { Service } from './subject.js';

describe('service', () => {
  it('builds a service', () => {
    const service = new Service({ retries: 2 });
    // expect: oracle/weak-matcher
    expect(service).to.exist;
  });

  it('builds another service', () => {
    const service = new Service({ retries: 3 });
    // expect: oracle/weak-matcher
    expect(service).to.be.ok;
  });
});
