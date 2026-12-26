import { expect, it } from 'vitest';
import { releaseUrl, renderPage, scroll, Scanner } from './page';

it('cursor still visible: the view scrolls one page', () => {
  const { cursor, firstLine } = renderPage({ mode: 'emacs' });
  expect(cursor).toEqual([1, 5]);
  expect(firstLine > 7).toBe(true);
});
