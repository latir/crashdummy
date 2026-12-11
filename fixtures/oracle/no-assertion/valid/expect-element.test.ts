import { expect, it } from 'vitest';
import { page } from '@vitest/browser/context';

it('shows the editor', async () => {
  await expect.element(page.getByRole('textbox', { name: 'col2-editor' })).toBeInTheDocument();
});
