import { expect, it } from 'vitest';
import { releaseUrl, renderPage, scroll, Scanner } from './page';

it('creates an instance', () => {
  const scanner = new Scanner();
  expect(scanner).toBeDefined();
});
