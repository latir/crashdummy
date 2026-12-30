import { test, expect } from 'vitest';
import { go } from './subject.js';

// expect: oracle/no-assertion
test('a handler stored in a variable is not run by the test', () => {
  const h = {
    onData(job: { id: number }) {
      expect(job).toBe(1);
    },
  };
  go(h);
});
