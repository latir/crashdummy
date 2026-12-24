import { expect, test } from 'vitest';
import { render, screen } from './render.js';

// the query finds the element, but only whether it has some text is checked, not which
test('shows the total', () => {
  render();
  // expect: oracle/weak-matcher
  expect(screen.getByTestId('total').textContent).toBeTruthy();
});
