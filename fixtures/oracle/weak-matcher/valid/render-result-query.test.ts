import { render } from '@testing-library/react';
import { expect, test } from 'vitest';

test('offers a way to save', () => {
  expect(render(ui).getByRole('button')).toBeTruthy();
});
