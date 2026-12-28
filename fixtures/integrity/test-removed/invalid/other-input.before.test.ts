import { expect, test } from 'vitest';
import { select } from './select.js';

test('opens with the first item', () => { // expect: integrity/test-removed
  const result = select(items.first);
  expect(result).toBe('ready');
  expect(result).not.toBe('error');
});
