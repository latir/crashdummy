import { expect, test } from 'vitest';
import { render, screen } from './render.js';

// finding an element by its text or role is the check: it exists only if the page is right
test('shows the delta', () => {
  render();
  expect(screen.getByText('Δ −1.50s')).toBeTruthy();
});

test('keeps the select disabled', () => {
  const wrapper = render();
  expect(wrapper.find('select').attributes('disabled')).toBeDefined();
});
