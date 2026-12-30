import { expect, it } from 'vitest';
import { releaseUrl, renderPage, scroll, Scanner } from './page';

const markup = renderPage();

it('links the pinned collector and keeps the sync limit', () => {
  expect(markup).toContain(`<a href="${releaseUrl}">Releases</a>`);
  expect(markup).toContain('Sync runs on macOS only.');
  expect(markup).not.toContain('no packaged release yet');
});
