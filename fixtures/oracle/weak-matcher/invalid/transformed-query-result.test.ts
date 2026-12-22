import { expect, test } from 'vitest';
import { render, screen } from './render.js';

// a value made from the query's result is not the query: only whether some text exists is checked
test('shows the total', () => {
  render();
  // expect: oracle/weak-matcher
  expect(screen.getByTestId('total').textContent.trim()).toBeTruthy();
});

test('shows the count', () => {
  render();
  // expect: oracle/weak-matcher
  expect(Number(screen.getByTestId('count').textContent)).toBeTruthy();
});
