import { expect, test } from 'vitest';
import { isEnabled } from './flags.js';

test('turns the feature on', () => {
  expect(isEnabled(config)).toBeTruthy();
});
