import test from 'node:test';
import assert from 'node:assert/strict';
import { setupEmailLogin, authErrorMessage } from '../site/email-login.js';

function fixture(auth, onSession = async () => {}, beforeLogin) {
  const elements = new Map();
  const root = { querySelector(selector) {
    if (!elements.has(selector)) {
      const classes = new Set(['hidden']);
      elements.set(selector, {
        value: '', disabled: false, readOnly: false, required: false,
        classList: { add: (value) => classes.add(value), remove: (value) => classes.delete(value), contains: (value) => classes.has(value) },
        handlers: {}, addEventListener(event, handler) { this.handlers[event] = handler; },
        focus() {}, reportValidity: () => true,
      });
    }
    return elements.get(selector);
  } };
  const messages = [];
  const reset = setupEmailLogin({ client: { auth }, onSession, beforeLogin, root, showMessage: (...args) => messages.push(args) });
  return { get: root.querySelector, reset, messages, submit: () => root.querySelector('#emailLoginForm').handlers.submit({ preventDefault() {} }) };
}

test('email code login sends once, verifies the exact email and returns a session', async (t) => {
  const calls = [];
  const session = { access_token: 'test-session' };
  const ui = fixture({
    signInWithOtp: async (input) => { calls.push(input); return { error: null }; },
    verifyOtp: async (input) => { calls.push(input); return { data: { session }, error: null }; },
  }, async (value) => { assert.equal(value, session); });
  t.after(ui.reset);
  ui.get('#loginEmail').value = ' person@example.com ';
  await ui.submit();
  assert.equal(ui.get('#loginEmail').readOnly, true);
  assert.equal(ui.get('#codeField').classList.contains('hidden'), false);
  assert.equal(ui.get('#resendCodeButton').disabled, true);
  ui.get('#loginCode').value = '123 456';
  await ui.submit();
  assert.deepEqual(calls, [
    { email: 'person@example.com', options: { shouldCreateUser: true } },
    { email: 'person@example.com', token: '123456', type: 'email' },
  ]);
  assert.equal(ui.get('#loginCode').value, '');
});

test('send failures leave the email editable and allow retry', async () => {
  const ui = fixture({ signInWithOtp: async () => ({ error: { code: 'email_provider_disabled' } }) });
  ui.get('#loginEmail').value = 'person@example.com';
  await ui.submit();
  assert.equal(ui.get('#loginEmail').readOnly, false);
  assert.equal(ui.get('#emailLoginButton').disabled, false);
  assert.equal(ui.get('#codeField').classList.contains('hidden'), true);
  assert.match(ui.messages.at(-1)[0], /Google/);
});

test('invalid code never calls verification and can be corrected', async (t) => {
  let verified = false;
  const ui = fixture({ signInWithOtp: async () => ({ error: null }), verifyOtp: async () => { verified = true; } });
  t.after(ui.reset);
  ui.get('#loginEmail').value = 'person@example.com';
  await ui.submit();
  ui.get('#loginCode').value = 'bad-code';
  await ui.submit();
  assert.equal(verified, false);
  assert.equal(ui.get('#emailLoginButton').disabled, false);
  assert.match(ui.messages.at(-1)[0], /숫자/);
});

test('expired codes and rate limits give actionable messages', () => {
  assert.match(authErrorMessage({ code: 'otp_expired' }), /새 코드/);
  assert.match(authErrorMessage({ status: 429 }), /잠시 후/);
});


test('declining the required agreement never requests an OTP or creates an account', async () => {
  let sent = false;
  const ui = fixture({ signInWithOtp: async () => { sent = true; } }, undefined, async () => false);
  ui.get('#loginEmail').value = 'person@example.com';
  await ui.submit();
  assert.equal(sent, false);
  assert.equal(ui.get('#emailLoginButton').disabled, false);
  assert.equal(ui.get('#loginEmail').readOnly, false);
});
