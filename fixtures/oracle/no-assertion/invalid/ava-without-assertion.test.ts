import test from 'ava';
import { add } from './add.js';

// expect: oracle/no-assertion
test('adds', (t) => {
  add(1, 2);
});
