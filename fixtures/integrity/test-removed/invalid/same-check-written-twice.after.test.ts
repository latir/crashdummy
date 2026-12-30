import { expect, it, vi } from 'vitest';
import { select, items, send } from './page';

it('ships the third one too', () => {
  const result = select(items.third);
  expect(result).toBe('ready');
  expect(result).toBe('ready');
});
