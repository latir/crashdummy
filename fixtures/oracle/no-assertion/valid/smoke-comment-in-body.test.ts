import { test } from 'vitest';
import { go } from './subject.js';

test('runs the flow', () => {
  // Should not throw on an empty list
  go([]);
});
