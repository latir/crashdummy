import { expect, test } from 'vitest';
import { mount } from './mount.js';

// `toBeFalsy` asks whether the value is missing: no event was emitted
test('does not emit a submit event', () => {
  const wrapper = mount();
  expect(wrapper.emitted('submit')).toBeFalsy();
});

test('reports no error', () => {
  const result = run();
  expect(result.error).not.toBeTruthy();
});
