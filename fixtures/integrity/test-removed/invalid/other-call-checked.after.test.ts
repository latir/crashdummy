import { expect, it, vi } from 'vitest';
import { select, items, send } from './page';

const notify = vi.fn();

it('reaches the last one in order', () => {
  send(notify, ['ann', 'bo', 'dee']);
  expect(notify).toHaveBeenNthCalledWith(3, 'dee');
  expect(notify).toHaveBeenCalledTimes(3);
});
