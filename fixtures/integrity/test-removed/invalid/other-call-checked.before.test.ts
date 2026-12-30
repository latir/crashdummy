import { expect, it, vi } from 'vitest';
import { select, items, send } from './page';

const notify = vi.fn();

// expect: integrity/test-removed
it('mails the first person', () => {
  send(notify, ['ann', 'bo', 'cy']);
  expect(notify).toHaveBeenNthCalledWith(1, 'ann');
  expect(notify).toHaveBeenCalledTimes(3);
});
