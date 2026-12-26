import { expect, test } from 'vitest';

// a missing canvas is null, which not.toBeFalsy() rejects, so this checks the lookup
test('has a canvas', () => {
  expect(document.querySelector('canvas')).not.toBeFalsy();
});
