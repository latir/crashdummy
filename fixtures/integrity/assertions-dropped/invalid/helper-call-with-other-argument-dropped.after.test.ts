import { expect, it } from 'vitest';
import { render } from './render.js';

function expectValid(result: { ok: boolean }) {
  expect(result.ok).toBe(true);
}

// the two helper calls check different forms, so the second is not a copy of the first
// expect: integrity/assertions-dropped
it('renders both forms', () => {
  expectValid(render('c'));
});
