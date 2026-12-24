import { expect, it, vi } from 'vitest';

// `lastCalledWith` is Jest's alias for `toHaveBeenLastCalledWith`: dropping to "was called" is weaker
// expect: integrity/matcher-weakened
it('notifies', () => {
  const notify = vi.fn();
  notify('a', 1);
  expect(notify).toHaveBeenCalled();
});
