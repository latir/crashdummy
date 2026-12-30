import { expect, it } from 'vitest';
import { session, checkItem, items } from './page';

const ready = (item: { status: string; kind: string }) => {
  expect(item.status).toBe('ready');
  expect(item.kind).toBe('book');
};

// expect: integrity/test-removed
it('has the first item ready', () => {
  checkItem(session);
  ready(items.first);
});
