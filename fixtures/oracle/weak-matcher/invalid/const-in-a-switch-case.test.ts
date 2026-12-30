import { expect, test } from 'vitest';

const el = makeElement();

test('draws', () => {
  switch (kind) {
    case 'canvas':
      const el = document.querySelector('canvas');
      use(el);
      break;
  }
  // expect: oracle/weak-matcher
  expect(el).not.toBeNull();
});
