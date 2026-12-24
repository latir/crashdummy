import { expect, it, vi } from 'vitest';

it('notifies', () => {
  const notify = vi.fn();
  notify('a', 1);
  expect(notify).lastCalledWith('a', 1);
});
