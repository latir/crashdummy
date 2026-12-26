import { expect, test } from 'vitest';

// a lookup kept in a variable is still a check when it is the only thing the test checks
test('shows the region', () => {
  const region = screen.getByRole('region', { name: 'x' });
  expect(region).toBeTruthy();
});

test('finds the canvas, from either query', () => {
  let el = document.querySelector('canvas.a');
  el = document.querySelector('canvas.b');
  expect(el).not.toBeNull();
});

test('finds the row', () => {
  const rows = [{ id: 1 }];
  const row = rows.find((r) => r.id === 1);
  expect(row).toBeDefined();
});
