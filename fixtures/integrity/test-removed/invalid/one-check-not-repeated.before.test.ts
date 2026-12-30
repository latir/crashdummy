import { expect, it } from 'vitest';
import { releaseUrl, renderPage, scroll, Scanner } from './page';

const markup = renderPage();

// expect: integrity/test-removed
it('points at the published release without typing a version', () => {
  expect(markup).toContain('<a href="/releases/latest">Releases</a>');
  expect(markup).toContain('Sync runs on macOS only.');
  expect(markup).not.toContain('no packaged release yet');
});
