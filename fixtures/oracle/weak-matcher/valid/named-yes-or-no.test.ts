import assert from 'node:assert';
import { test } from 'node:test';
import sinon from 'sinon';
import { reveal, skillVisibleIn, update } from './commands.js';

test('bare sources still work', () => {
  const ok = update('a');
  assert.ok(ok);
});

test('a restricted skill matches by channel id', () => {
  assert.ok(skillVisibleIn('restricted', { channelId: 'c1' }));
});

test('focuses the view', () => {
  const stub = sinon.stub();
  reveal(stub);
  assert.ok(stub.calledOnceWith('focus'));
});
