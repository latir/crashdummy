import { expect, it } from 'vitest';
import { render, screen } from './render.js';

// three copies of one check became one check: an exact copy is not another check
it('shows status summary cards', () => {
  render();
  expect(screen.getAllByText('1').length).toBeGreaterThanOrEqual(3);
});
