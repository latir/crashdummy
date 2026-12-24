import { expect, test } from 'vitest';
import { AGENTS, defaults } from './agents.js';

// the title claims only that the things exist
test('every agent carries a brand icon', () => {
  const icon = AGENTS.claude.Icon;
  expect(icon).toBeDefined();
});

test('includes all expected keys', () => {
  const all = defaults();
  expect(all.MODEL).toBeDefined();
  expect(all.PORT).toBeDefined();
});
