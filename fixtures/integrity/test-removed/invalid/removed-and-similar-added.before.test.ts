import { expect, it } from 'vitest';
import { resolveBackend, probe } from './backend';

// expect: integrity/test-removed
it('honours an explicit override', () => {
  const backend = resolveBackend({ SANDBOX_BACKEND: 'modal' }, probe('darwin', true));
  expect(backend).toBe('modal');
});
