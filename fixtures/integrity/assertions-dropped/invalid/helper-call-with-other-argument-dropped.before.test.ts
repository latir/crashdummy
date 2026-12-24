import { expect, it } from 'vitest';
import { render } from './render.js';

function expectValid(result: { ok: boolean }) {
  expect(result.ok).toBe(true);
}

it('renders both forms', () => {
  expectValid(render('c'));
  expectValid(render('d'));
});
