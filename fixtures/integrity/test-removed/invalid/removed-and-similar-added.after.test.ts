import { expect, it } from 'vitest';
import { resolveBackend, probe } from './backend';

it('builds the run arguments', () => {
  const backend = resolveBackend({}, probe('linux', false));
  expect(backend.args).toEqual(['run', '--rm']);
});
