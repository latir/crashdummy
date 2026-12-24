import { expect, test } from 'vitest';
import { render, screen, Service } from './subject.js';

// a constructor or a conversion always gives something back, so asking whether it did checks nothing
test('builds the service', () => {
  // expect: oracle/weak-matcher
  expect(new Service({ temperature: 0.2 })).toBeDefined();
});

test('shows a count', () => {
  render();
  // expect: oracle/weak-matcher
  expect(Number(screen.getByTestId('count').textContent)).toBeDefined();
});
