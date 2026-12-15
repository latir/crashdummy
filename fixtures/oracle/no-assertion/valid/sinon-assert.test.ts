import sinon from 'sinon';
import { it } from 'vitest';
import { run } from './run.js';

it('calls the handler once', async () => {
  const handler = sinon.stub().resolves();
  await run(handler);
  sinon.assert.calledOnce(handler);
});
