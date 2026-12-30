import { expect, test } from 'vitest';
import { select } from './select.js';

test('handles a late choice', () => {
  const result = select(items.third);
  expect(result).toBe('ready');
  expect(result).not.toBe('error');
});
