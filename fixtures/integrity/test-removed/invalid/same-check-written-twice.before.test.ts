import { expect, it, vi } from 'vitest';
import { select, items, send } from './page';

// expect: integrity/test-removed
it('has the first item ready', () => {
  const result = select(items.first);
  expect(result).toBe('ready');
  expect(result).toBe('ready');
});
