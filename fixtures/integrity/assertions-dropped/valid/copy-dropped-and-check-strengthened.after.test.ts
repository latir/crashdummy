import { expect, it } from 'vitest';
import { load } from './config.js';

// the copy went and the port check became a stronger one on the same value
it('loads the config', () => {
  expect(load().name).toBe('app');
  expect(load().port).toBe(8080);
});
