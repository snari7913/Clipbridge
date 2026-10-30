import test from 'node:test';
import assert from 'node:assert/strict';
import { setupLegalConsent } from '../site/legal-consent.js';
import { LEGAL_VERSION } from '../site/legal-content.js';
function fixture({ existing = false, failSave = false, pending = false } = {}) {
  const elements = new Map();
  function element(id) {
    if (!elements.has(id)) elements.set(id, { checked: false, disabled: false, handlers: {},
      classList: { add() {}, remove() {} }, focus() {},
      addEventListener(name, handler) { this.handlers[name] = handler; },
    });
    return elements.get(id);
  }
  const dialog = { open: false, handlers: {}, setAttribute() {},
    querySelector: id => element(id.slice(1)),
    addEventListener(name, handler) { this.handlers[name] = handler; },
    showModal() { this.open = true; }, close() { this.open = false; this.handlers.close?.(); },
  };
  const root = { createElement: () => dialog, body: { append() {} }, addEventListener() {} };
  const stored = new Map(pending ? [['clipbridge-legal-consent', LEGAL_VERSION]] : []);
  const storage = { getItem: key => stored.get(key), setItem: (key, value) => stored.set(key,value), removeItem: key => stored.delete(key) };
  const calls = [];
  const client = { rpc(name, args) { calls.push({name,args}); return { async abortSignal() {
    return { data: name === 'has_legal_consent' ? existing : null, error: failSave && name === 'accept_legal_consent' ? new Error('offline') : null };
  } }; } };
  return { ui: setupLegalConsent({client,root,storage}), calls, stored, dialog, element };
}
const session = { user: { id: 'account-one' } };
test('existing consent proceeds without a modal and is checked per account', async () => {
  const f = fixture({existing:true});
  assert.equal(await f.ui.ensure(session),true);
  assert.equal(await f.ui.ensure(session),true);
  assert.equal(f.calls.length,1);
  assert.equal(f.dialog.open,false);
  await f.ui.ensure({user:{id:'account-two'}});
  assert.equal(f.calls.length,2);
});
test('OAuth pending consent is saved to the authenticated account before proceeding', async () => {
  const f = fixture({pending:true});
  assert.equal(await f.ui.ensure(session),true);
  assert.deepEqual(f.calls.map(x=>x.name),['has_legal_consent','accept_legal_consent']);
  assert.deepEqual(f.calls[1].args,{p_version:LEGAL_VERSION});
  assert.equal(f.stored.size,0);
});
test('save failure blocks access and retains pending consent for retry', async () => {
  const f = fixture({pending:true,failSave:true});
  await assert.rejects(f.ui.ensure(session),/약관 동의/);
  assert.equal(f.stored.size,1);
  await assert.rejects(f.ui.ensure(session),/약관 동의/);
  assert.equal(f.calls.length,4);
});
test('a missing agreement cannot proceed; cancellation does not save consent', async () => {
  const f = fixture();
  const result = f.ui.ensure(session);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(f.dialog.open,true);
  f.element('legalTerms').checked = true;
  f.element('legalTerms').handlers.change();
  assert.equal(f.element('legalContinue').disabled,true);
  f.element('legalContinue').handlers.click();
  assert.equal(f.stored.size,0);
  f.element('legalCancel').handlers.click();
  assert.equal(await result,false);
  assert.deepEqual(f.calls.map(x=>x.name),['has_legal_consent']);
});
