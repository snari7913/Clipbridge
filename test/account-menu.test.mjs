import test from 'node:test';
import assert from 'node:assert/strict';
import { setupAccountMenu, testerInviteUrl } from '../site/account-menu.js';

function fixture({ developer = false, token = null, pro = false, mobile = false } = {}) {
  let proActive = pro;
  let accessFailed = false;
  const elements = new Map();
  const root = { addEventListener() {}, querySelector(id) {
    if (!elements.has(id)) {
      const classes = new Set(['hidden']);
      elements.set(id, { textContent: '', value: '', open: false, disabled: false,
        classList: { add: name => classes.add(name), remove: name => classes.delete(name), toggle: (name, value) => value ? classes.add(name) : classes.delete(name), contains: name => classes.has(name) },
        showModal(){this.open=true;},close(){this.open=false;},handlers: {}, addEventListener(event, handler) { this.handlers[event] = handler; }, contains() { return false; },
      });
    }
    return elements.get(id);
  } };
  const stored = new Map();
  const calls = [];
  const storage = { getItem: name => stored.get(name), setItem: (name, value) => stored.set(name, value), removeItem: name => stored.delete(name) };
  const page = { navigator:{userAgent:mobile?'iPhone Mobile':'Windows NT 10.0'}, location: { hash: token ? '#tester=' + token : '', pathname: '/app/', search: '' }, history: { replaceState() {} } };
  const client = { rpc(name, args) { calls.push({ name, args }); return { async abortSignal() {
    if (name === 'redeem_tester_invite') proActive = true;
    if (accessFailed && name === 'get_account_access') return {error: new Error('offline')};
    return { data: name === 'create_named_tester_invite' ? { token: 'b'.repeat(64),invite_id:'12345678-1234-4234-8234-123456789abc' } : { developer, pro: name === 'redeem_tester_invite' || proActive }, error: null };
  } }; } };
  const menu = setupAccountMenu({ client, root, storage, page });
  return { menu, calls, stored, setPro: value => { proActive = value; }, failAccess: () => { accessFailed = true; }, get: id => root.querySelector('#' + id) };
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
  assert.equal(owner.get('testerIssueDialog').open,true);
  owner.get('testerInviteName').value='테스터';
  await owner.get('testerIssueForm').handlers.submit({preventDefault(){}});
  assert.equal(owner.get('testerInviteUrl').value, testerInviteUrl('b'.repeat(64),'12345678-1234-4234-8234-123456789abc'));
  owner.menu.stop();
  assert.equal(owner.get('testerInviteUrl').value, '');
  assert.equal(owner.get('accountMenu').classList.contains('hidden'), true);
});

test('a link survives login and completes Pro enrollment for the signed-in account', async () => {
  const token = 'a'.repeat(64);
  const ui = fixture({ token });
  assert.match(ui.get('testerNotice').textContent, /로그인/);
  await ui.menu.start({ user: { email: 'tester@example.com' } });
  assert.equal(ui.calls[1].name, 'redeem_tester_invite');
  assert.equal(ui.calls[1].args.p_token, token);
  assert.equal(ui.get('testerNotice').textContent, 'Pro 등록 완료');
  assert.equal(ui.stored.size, 0);
});

test('free accounts never see the send action and cannot pass the preflight', async () => {
  const ui = fixture();
  await ui.menu.start({ user: { email: 'free@example.com' } });
  assert.equal(ui.get('sendFileButton').classList.contains('hidden'), true);
  assert.match(ui.get('proTitle').textContent, /Pro 전용/);
  assert.equal(await ui.menu.canSendFiles(), false);
});

test('confirmed Pro can send but logout immediately hides the action', async () => {
  const ui = fixture({ token: 'a'.repeat(64) });
  await ui.menu.start({ user: { email: 'tester@example.com' } });
  assert.equal(ui.get('sendFileButton').classList.contains('hidden'), false);
  assert.equal(await ui.menu.canSendFiles(), true);
  ui.menu.stop();
  assert.equal(ui.get('sendFileButton').classList.contains('hidden'), true);
  assert.equal(await ui.menu.canSendFiles(), false);
});


test('revocation and failed access checks hide previously available sending', async () => {
  for (const fail of [false,true]) {
    const ui = fixture({token:'a'.repeat(64)});
    await ui.menu.start({user:{email:'tester@example.com'}});
    assert.equal(ui.get('sendFileButton').classList.contains('hidden'),false);
    if (fail) ui.failAccess(); else ui.setPro(false);
    assert.equal(await ui.menu.canSendFiles(),false);
    assert.equal(ui.get('sendFileButton').classList.contains('hidden'),true);
  }
});

test('a desktop deep link before login is redeemed after the user signs in', async () => {
  const ui=fixture();const token='c'.repeat(64);
  await ui.menu.acceptInvite(token);
  assert.equal(ui.calls.length,0);
  assert.equal(ui.stored.get('clipbridge-tester-invite'),token);
  await ui.menu.start({user:{email:'tester@example.com'}});
  assert.equal(ui.calls[1].name,'redeem_tester_invite');
  assert.equal(ui.calls[1].args.p_token,token);
  assert.equal(ui.get('testerNotice').textContent,'Pro 등록 완료');
});
test('a desktop deep link for a signed-in account enrolls immediately', async () => {
  const ui=fixture();await ui.menu.start({user:{email:'tester@example.com'}});
  await ui.menu.acceptInvite('d'.repeat(64));
  assert.equal(ui.get('testerNotice').textContent,'Pro 등록 완료');
  assert.equal(ui.get('sendFileButton').classList.contains('hidden'),false);
  await assert.rejects(ui.menu.acceptInvite('bad'),/invalid_invite/);
});


test('an existing Pro account cannot register again or consume an invitation', async () => {
  const ui=fixture({token:'a'.repeat(64),pro:true});
  await ui.menu.start({user:{email:'pro@example.com'}});
  assert.equal(ui.calls.some(call=>call.name==='redeem_tester_invite'),false);
  assert.equal(ui.stored.size,0);
  assert.equal(ui.get('testerNotice').textContent,'이미 Pro를 사용 중인 계정입니다.');
  assert.equal(ui.get('sendFileButton').classList.contains('hidden'),false);
});

test('a pending invitation cannot enroll a mobile account',async()=>{
 const ui=fixture({token:'a'.repeat(64),mobile:true});await ui.menu.start({user:{email:'mobile@example.invalid'}});
 assert.equal(ui.calls.filter(c=>c.name==='redeem_tester_invite').length,0);
 assert.match(ui.get('testerNotice').textContent,/PC/);assert.equal(ui.stored.size,0);
});
