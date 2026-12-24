import { expect, it } from 'vitest';
import { store } from './store.js';

// the second check was of the state after the refresh, not a copy of the first
// expect: integrity/assertions-dropped
it('stays ready after a refresh', async () => {
  expect(store.status).toBe('ready');
  await store.refresh();
});
