import { expect, test } from 'vitest';
import { mount } from './page.js';

// a query that finds only what it looks for is not reported when it is not kept in a variable
test('finds the select', () => {
  const wrapper = mount();
  const select = wrapper.find('select');
  // expect: oracle/weak-matcher
  expect(select).toBeTruthy();
});

test('lists the items', () => {
  const items = document.querySelectorAll('.a');
  // expect: oracle/weak-matcher
  expect(items).toBeDefined();
});

test('reads the text of a found node', () => {
  const text = screen.getByRole('x').textContent;
  // expect: oracle/weak-matcher
  expect(text).toBeTruthy();
});
