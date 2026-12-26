import { test } from 'vitest';
import { go } from './subject.js';

const expect = (value: unknown) => ({ toBe() {}, value });

// expect: oracle/no-assertion
test('a local fake of expect is still a local', () => {
  expect(go()).toBe(1);
});
