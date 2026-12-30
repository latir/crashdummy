import { expect, it } from 'vitest';
import { releaseUrl, renderPage, scroll, Scanner } from './page';

// expect: integrity/test-removed
it('scrolls one page, cursor still visible', () => {
  const editor = scroll({ strict: true, line: 40 });
  expect(editor.cursor).toEqual([40, 0]);
  expect(editor.top >= 30).toBe(true);
});
