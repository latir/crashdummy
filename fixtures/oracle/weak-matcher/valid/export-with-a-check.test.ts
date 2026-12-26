import { expect, test } from 'vitest';
import './setup.js';

test('should export the api to globalThis', () => {
  expect(globalThis.api).toBeDefined();
});
