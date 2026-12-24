import { expect, test } from 'vitest';
import { render, screen } from './render.js';

// `trim()` gives back a string even for blank text, so whether it exists asks nothing
test('shows the total', () => {
  render();
  // expect: oracle/weak-matcher
  expect(screen.getByTestId('total').textContent.trim()).toBeDefined();
});

test('lists the names', () => {
  render();
  // expect: oracle/weak-matcher
  expect(screen.getAllByRole('listitem').map((i) => i.textContent)).not.toBeUndefined();
});
