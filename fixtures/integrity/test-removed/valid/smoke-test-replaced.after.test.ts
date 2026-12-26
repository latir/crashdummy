import { expect, it } from 'vitest';
import { releaseUrl, renderPage, scroll, Scanner } from './page';

it('reads the languages of a project', () => {
  const scanner = new Scanner();
  const found = scanner.scan('fixtures/simple');
  expect(found.languages).toEqual(['ts']);
  expect(scanner).toBeDefined();
});
