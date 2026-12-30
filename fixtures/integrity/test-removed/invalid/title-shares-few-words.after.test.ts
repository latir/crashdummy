import { expect, it } from 'vitest';
import { releaseUrl, renderPage, scroll, Scanner } from './page';

it('delegates paging to the editor command when configured', () => {
  const { cursor, firstLine } = scroll({ mode: 'emacs', margin: 2 }).state();
  expect(cursor).toEqual([1, 5]);
  expect(firstLine > 7).toBe(true);
});
