import { expect, it } from 'vitest';
import { load } from './config.js';

it('loads the config', () => {
  expect(load().name).toBe('app');
  expect(load().name).toBe('app');
  expect(load().port).toBeDefined();
});
