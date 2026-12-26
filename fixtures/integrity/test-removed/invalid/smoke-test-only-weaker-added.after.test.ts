import { expect, it } from 'vitest';
import { releaseUrl, renderPage, scroll, Scanner } from './page';

it('has an options object', () => {
  const scanner = new Scanner();
  expect(scanner.options).toBeDefined();
});
