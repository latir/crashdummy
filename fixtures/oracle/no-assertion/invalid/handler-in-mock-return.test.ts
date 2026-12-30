import { test, vi } from 'vitest';
import { go } from './subject.js';

// expect: oracle/no-assertion
test('a handler returned by a mock setup is not a check', () => {
  vi.fn().mockReturnValue({
    run() {
      expect(1).toBe(1);
    },
  });
  go();
});
