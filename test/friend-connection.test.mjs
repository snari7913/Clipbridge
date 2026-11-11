import test from 'node:test';
import assert from 'node:assert/strict';
import { setupFriendConnection, normalizeFriendCode, formatFriendCode, remainingCodeTime } from '../site/friend-connection.js';

function fixture(t, overrides = {}) {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const elements = new Map();
  const root = { querySelector(selector) {
    if (!elements.has(selector)) {
      const classes = new Set();
      elements.set(selector, {
        value: '', textContent: '', disabled: false,
        classList: { toggle(name, enabled) { enabled ? classes.add(name) : classes.delete(name); }, contains: (name) => classes.has(name) },
        handlers: {}, addEventListener(event, callback) { this.handlers[event] = callback; },
      });
    }
    return elements.get(selector);
  } };
  const server = { current: null, calls: [] };
  const changes = [];
  const client = { rpc(name, args) {
    server.calls.push({ name, args });
    return { async abortSignal() {
      if (overrides[name]) return overrides[name](args);
      if (name === 'create_friend_code') server.current = {
        id: 'room', code: 'AB12CD34EF56', status: 'waiting', expires_at: new Date(Date.now() + 600_000).toISOString(),
      };
      if (name === 'claim_friend_code') server.current = { id: 'room', status: 'connected', peer_device_id: 'peer' };
      if (name === 'disconnect_friend') server.current = null;
      // The server never returns the original code from the status endpoint.
      return { data: server.current ? { ...server.current, ...(name === 'get_friend_connection' ? { code: undefined } : {}) } : null, error: null };
    } };
  } };
  const controller = setupFriendConnection({ client, deviceId: 'this-device', root, onConnectionChange: async (value) => changes.push(value) });
  t.after(() => controller.stop());
  return { controller, server, changes, get: (id) => root.querySelector(`#${id}`), submit: () => root.querySelector('#friendJoinForm').handlers.submit({ preventDefault() {} }) };
}

test('connection codes normalize separators and display a ten-minute countdown', () => {
  assert.equal(normalizeFriendCode(' ab12-cd34 ef56 '), 'AB12CD34EF56');
  assert.equal(formatFriendCode('AB12CD34EF56'), 'AB12-CD34-EF56');
  assert.equal(remainingCodeTime('2026-01-01T00:10:00Z', Date.parse('2026-01-01T00:00:00Z')), '10:00');
  assert.equal(remainingCodeTime('2026-01-01T00:10:00Z', Date.parse('2026-01-01T00:10:00Z')), '0:00');
  assert.equal(remainingCodeTime('invalid'), '0:00');
});

test('issuing a code does not switch recipients; claiming switches only to the accepted room', async (t) => {
  const ui = fixture(t);
  await ui.controller.start({ user: { id: 'user' } });
  await ui.get('createFriendCode').handlers.click();
  assert.equal(ui.get('friendCodeValue').textContent, 'AB12-CD34-EF56');
  assert.match(ui.get('friendCodeExpiry').textContent, /10:00/);
  assert.deepEqual(ui.changes, []);
  ui.get('friendCodeInput').value = ' ba98-7654 3210 ';
  await ui.submit();
  assert.equal(ui.server.calls.at(-1).args.p_code, 'BA9876543210');
  assert.equal(ui.changes[0].id, 'room');
  assert.equal(ui.get('friendCodeInput').value, '');
  assert.equal(ui.get('createFriendCode').disabled, true);
  assert.equal(ui.get('friendCodeDisplay').classList.contains('hidden'), true);
  assert.equal(ui.get('friendMessage').textContent, '기기 연결 중…');
  ui.controller.setPeerConnected(true);
  assert.equal(ui.get('friendMessage').textContent, '기기와 연결됐어요');
  await ui.get('friendDisconnect').handlers.click();
  assert.equal(ui.changes.at(-1), null);
  assert.equal(ui.get('createFriendCode').disabled, false);
});

test('issuer discovers acceptance and disconnection through server polling', async (t) => {
  const ui = fixture(t);
  await ui.controller.start({ user: { id: 'owner' } });
  await ui.get('createFriendCode').handlers.click();
  ui.server.current = { id: 'room', status: 'connected', peer_device_id: 'peer' };
  t.mock.timers.tick(2000);
  await new Promise(setImmediate);
  assert.equal(ui.changes[0].id, 'room');
  ui.server.current = null;
  t.mock.timers.tick(2000);
  await new Promise(setImmediate);
  assert.equal(ui.changes.at(-1), null);
});

test('invalid, expired and rate-limited codes never activate a connection', async (t) => {
  let error = 'invalid_code';
  const ui = fixture(t, { claim_friend_code: () => ({ data: { error }, error: null }) });
  await ui.controller.start({ user: { id: 'guest' } });
  ui.get('friendCodeInput').value = 'short';
  await ui.submit();
  assert.equal(ui.server.calls.filter((call) => call.name === 'claim_friend_code').length, 0);
  ui.get('friendCodeInput').value = 'AB12-CD34-EF56';
  await ui.submit();
  assert.match(ui.get('friendMessage').textContent, /만료/);
  error = 'rate_limited';
  await ui.submit();
  assert.match(ui.get('friendMessage').textContent, /1분/);
  assert.deepEqual(ui.changes, []);
});

test('logout ignores a delayed room response and revokes an outstanding code', async (t) => {
  let finish;
  const ui = fixture(t, { get_friend_connection: () => new Promise((resolve) => { finish = resolve; }) });
  const starting = ui.controller.start({ user: { id: 'user' } });
  ui.controller.stop();
  finish({ data: { id: 'stale', status: 'connected' }, error: null });
  await starting;
  assert.deepEqual(ui.changes, []);
  await ui.get('createFriendCode').handlers.click();
  assert.equal(ui.server.calls.length, 1);
});

test('explicit logout revokes a code before forgetting it', async (t) => {
  const ui = fixture(t);
  await ui.controller.start({ user: { id: 'user' } });
  await ui.get('createFriendCode').handlers.click();
  await ui.controller.disconnect();
  assert.equal(ui.server.calls.at(-1).name, 'disconnect_friend');
  assert.equal(ui.server.current, null);
});
