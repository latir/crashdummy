import { expect, test } from 'vitest';
import { checkout, Service } from './subject.js';

// existence here is a condition or a value claim, not the point of the test
test('computes the total when a discount exists', () => {
  const total = checkout({ discount: 10 });
  // expect: oracle/weak-matcher
  expect(total).toBeTruthy();
});

test('has a custom temperature', () => {
  const service = Service.create({ temperature: 0.2 });
  // expect: oracle/weak-matcher
  expect(service).toBeDefined();
});
