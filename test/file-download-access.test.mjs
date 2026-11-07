import test from 'node:test';
import assert from 'node:assert/strict';
import handler from '../site/netlify/functions/files.mjs';

const transferId = '11111111-1111-4111-8111-111111111111';
function fixture(t, { visible = true, status = 'ready', expired = false, pro = true } = {}) {
  const calls = [];
  for (const key of ['R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET_NAME']) {
    const previous = process.env[key];
    process.env[key] = 'local-test-only';
    t.after(() => previous === undefined ? delete process.env[key] : process.env[key] = previous);
  }
  t.mock.method(globalThis, 'fetch', async (input) => {
    const url = new URL(input);
    calls.push(url.pathname);
    if (url.pathname === '/auth/v1/user') return Response.json({ id: 'recipient' });
    if (url.pathname === '/rest/v1/pro_entitlements') return Response.json(pro ? [{ status: 'active' }] : []);
    if (url.pathname === '/rest/v1/file_transfers') return Response.json(visible ? [{
      id: transferId, user_id: 'sender', object_key: `sender/${transferId}`, status,
      file_name: 'shared.txt', size_bytes: 5,
      expires_at: new Date(Date.now() + (expired ? -1000 : 60_000)).toISOString(),
    }] : []);
    throw new Error(`Unexpected network request: ${url.origin}${url.pathname}`);
  });
  return { calls, request: (action, extra = {}) => handler(new Request('http://localhost/api/files', {
    method: 'POST', headers: { authorization: `Bearer ${'test-token-'.repeat(5)}`, 'content-type': 'application/json' },
    body: JSON.stringify({ action, transferId, ...extra }),
  })) };
}

test('an authorized recipient can download without purchasing Pro', async (t) => {
  const api = fixture(t);
  const response = await api.request('download');
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.expiresIn, 300);
  assert.equal(new URL(result.url).protocol, 'https:');
  assert.equal(api.calls.includes('/rest/v1/pro_entitlements'), false);
});

test('RLS-hidden files never produce signed download URLs', async (t) => {
  const api = fixture(t, { visible: false });
  const response = await api.request('download');
  assert.equal(response.status, 404);
  assert.equal((await response.json()).error, 'transfer_not_found');
});

test('a recipient cannot complete or abort the sender upload', async (t) => {
  const api = fixture(t);
  for (const action of ['complete', 'abort']) {
    const response = await api.request(action);
    assert.equal(response.status, 403);
    assert.equal((await response.json()).error, 'forbidden');
  }
});

test('expired file links cannot be reissued', async (t) => {
  const api = fixture(t, { expired: true });
  const response = await api.request('download');
  assert.equal(response.status, 410);
});


test('a free account cannot initiate an upload or access storage signing', async (t) => {
  const api = fixture(t, {pro:false});
  const response = await api.request('initiate');
  assert.equal(response.status,403);
  assert.equal((await response.json()).error,'pro_required');
  assert.equal(api.calls.includes('/rest/v1/file_transfers'),false);
});


test('invalid file recipients are rejected before storing transfer metadata', async (t) => {
  const api=fixture(t);
  for(const targetDeviceId of ['', ' ', 'x'.repeat(201), {}]) {
    const response=await api.request('initiate',{targetDeviceId});
    assert.equal(response.status,400);
    assert.equal((await response.json()).error,'invalid_request');
  }
  assert.equal(api.calls.includes('/rest/v1/file_transfers'),false);
});
