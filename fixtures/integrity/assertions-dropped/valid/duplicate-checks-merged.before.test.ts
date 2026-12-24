import { expect, it } from 'vitest';
import { render, screen } from './render.js';

it('shows status summary cards', () => {
  render();
  expect(screen.getByText('1')).toBeInTheDocument();
  expect(screen.getByText('1')).toBeInTheDocument();
  expect(screen.getByText('1')).toBeInTheDocument();
});
