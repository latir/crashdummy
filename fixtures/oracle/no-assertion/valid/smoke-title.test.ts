import { it } from 'vitest';
import { render } from './render.js';

// the test is that it does not throw: failing means the call threw
it('renders without throwing', () => {
  render();
});

it('does not crash on an empty list', () => {
  render([]);
});

it('closes a queue that does not exist gracefully', async () => {
  await render('missing');
});
