import test from 'node:test';
import assert from 'node:assert/strict';
import { withTimeout, needsReconnect, validClipboardPayload } from '../src/desktop-recovery.js';

test('reconnects after Windows sleep even if WebSocket still claims to be connected', () => {
  assert.equal(needsReconnect({ channelState: 'joined', socketConnected: true, elapsedMs: 120_000 }), true);
  assert.equal(needsReconnect({ channelState: 'joined', socketConnected: false, elapsedMs: 100 }), true);
  assert.equal(needsReconnect({ channelState: 'closed', socketConnected: true, elapsedMs: 100 }), true);
  assert.equal(needsReconnect({ channelState: 'joined', socketConnected: true, elapsedMs: 30_000 }), false);
});

test('login calls cannot leave the login button waiting forever', async () => {
  await assert.rejects(withTimeout(new Promise(() => {}), 5, 'timed out'), /timed out/);
  assert.equal(await withTimeout(Promise.resolve('session'), 100, 'timed out'), 'session');
  await assert.rejects(withTimeout(Promise.reject(new Error('offline')), 100, 'timed out'), /offline/);
});

test('validates incoming Unicode clipboard text without allowing malformed events', () => {
  assert.equal(validClipboardPayload({ id: 'id', deviceId: 'windows', text: '한글 📋\r\ntext' }), true);
  for (const payload of [null, {}, { id: 'id', text: 'text' }, { id: 'id', deviceId: 'windows', text: '' }, { id: 'id', deviceId: 'windows', text: '가'.repeat(333334) }]) {
    assert.equal(validClipboardPayload(payload), false);
  }
});
