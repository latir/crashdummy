import { expect, it } from 'vitest';
import { store } from './store.js';

it('stays ready after a refresh', async () => {
  expect(store.status).toBe('ready');
  await store.refresh();
  expect(store.status).toBe('ready');
});
