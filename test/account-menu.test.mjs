import test from 'node:test';
import assert from 'node:assert/strict';
import { setupAccountMenu, testerInviteUrl } from '../site/account-menu.js';

function fixture({ developer = false, token = null } = {}) {
  const elements = new Map();
  const root = { addEventListener() {}, querySelector(id) {
    if (!elements.has(id)) {
      const classes = new Set(['hidden']);
      elements.set(id, { textContent: '', value: '', open: false, disabled: false,
        classList: { add: name => classes.add(name), remove: name => classes.delete(name), toggle: (name, value) => value ? classes.add(name) : classes.delete(name), contains: name => classes.has(name) },
        handlers: {}, addEventListener(event, handler) { this.handlers[event] = handler; }, contains() { return false; },
      });
    }
    return elements.get(id);
  } };
  const stored = new Map();
  const calls = [];
  const storage = { getItem: name => stored.get(name), setItem: (name, value) => stored.set(name, value), removeItem: name => stored.delete(name) };
  const page = { location: { hash: token ? '#tester=' + token : '', pathname: '/app/', search: '' }, history: { replaceState() {} } };
  const client = { rpc(name, args) { calls.push({ name, args }); return { async abortSignal() {
    return { data: name === 'create_tester_invite' ? { token: 'b'.repeat(64) } : { developer, pro: name === 'redeem_tester_invite' || Boolean(token) }, error: null };
  } }; } };
  const menu = setupAccountMenu({ client, root, storage, page });
  return { menu, calls, stored, get: id => root.querySelector('#' + id) };
}

test('only the server-confirmed developer sees invitation issuance', async () => {
  const normal = fixture();
  await normal.menu.start({ user: { email: 'snari7913@gmail.com' } });
  assert.equal(normal.get('issueTesterLink').classList.contains('hidden'), true);
  const owner = fixture({ developer: true });
  await owner.menu.start({ user: { email: 'snari7913@gmail.com' } });
  assert.equal(owner.get('issueTesterLink').classList.contains('hidden'), false);
  assert.equal(owner.get('menuAccountEmail').textContent, 'snari7913@gmail.com');
  await owner.get('issueTesterLink').handlers.click();
  assert.equal(owner.get('testerInviteUrl').value, testerInviteUrl('b'.repeat(64)));
  owner.menu.stop();
  assert.equal(owner.get('testerInviteUrl').value, '');
  assert.equal(owner.get('accountMenu').classList.contains('hidden'), true);
});

test('a link survives login and completes Pro enrollment for the signed-in account', async () => {
  const token = 'a'.repeat(64);
  const ui = fixture({ token });
  assert.match(ui.get('testerNotice').textContent, /로그인/);
  await ui.menu.start({ user: { email: 'tester@example.com' } });
  assert.equal(ui.calls[0].name, 'redeem_tester_invite');
  assert.equal(ui.calls[0].args.p_token, token);
  assert.equal(ui.get('testerNotice').textContent, 'Pro 등록 완료');
  assert.equal(ui.stored.size, 0);
});
