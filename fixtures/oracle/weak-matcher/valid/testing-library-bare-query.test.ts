import { render } from '@testing-library/react';
import { expect, test } from 'vitest';
import { Panel } from './panel.js';

// a query destructured from render() is Testing Library's, so it throws on a miss
test('shows the button', () => {
  const { getByRole } = render(Panel());
  const button = getByRole('button');
  expect(button).toBeTruthy();
});
