import { expect, test } from 'vitest';

// a `let` is not a known value: the rule cannot tell which query the check sees
test('finds the canvas, from either query', () => {
  let el = document.querySelector('canvas.a');
  el = document.querySelector('canvas.b');
  // expect: oracle/weak-matcher
  expect(el).not.toBeNull();
});

// a value set on one path only: without the lookup, the check still passes when enabled is false
test('finds the canvas when enabled', () => {
  let el;
  if (enabled) el = document.querySelector('canvas');
  // expect: oracle/weak-matcher
  expect(el).not.toBeNull();
});

// a helper that writes the variable changes it, and the check does not see that write
test('a helper resets the canvas', () => {
  let el = document.querySelector('canvas');
  const reset = () => {
    el = {};
  };
  reset();
  // expect: oracle/weak-matcher
  expect(el).toBeTruthy();
});
