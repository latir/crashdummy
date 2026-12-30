import { expect, it } from 'vitest';
import { session, checkItem, items } from './page';

const ready = (item: { status: string; kind: string }) => {
  expect(item.status).toBe('ready');
  expect(item.kind).toBe('book');
};

it('ships the third one too', () => {
  checkItem(session);
  ready(items.third);
});
