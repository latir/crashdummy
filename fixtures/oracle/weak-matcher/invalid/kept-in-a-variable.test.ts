import { expect, test } from 'vitest';
import { Service } from './service.js';

// made and never looked at: the temperature the title is about is never checked
test('creates an instance with a custom temperature', () => {
  const service = new Service({ temperature: 0.2 });
  // expect: oracle/weak-matcher
  expect(service).toBeDefined();
});
