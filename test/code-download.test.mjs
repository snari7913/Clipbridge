import test from 'node:test';
import assert from 'node:assert/strict';
import handler from '../site/netlify/functions/code-download.mjs';

test('friend downloads reject unauthenticated and untrusted-origin requests before storage access', async () => {
 assert.equal((await handler(new Request('https://clipbridge.duckdns.org/api/code-download',{method:'POST'}))).status,401);
 assert.equal((await handler(new Request('https://clipbridge.duckdns.org/api/code-download',{method:'POST',headers:{origin:'https://attacker.example'}}))).status,403);
 assert.equal((await handler(new Request('https://clipbridge.duckdns.org/api/code-download'))).status,405);
});
test('native preflight only allows known app origins', async () => {
 const response = await handler(new Request('https://clipbridge.duckdns.org/api/code-download',{method:'OPTIONS',headers:{origin:'http://tauri.localhost'}}));
 assert.equal(response.status,204);
 assert.equal(response.headers.get('access-control-allow-origin'),'http://tauri.localhost');
});
test('cannot sign another recipients share or an arbitrary object key', async t => {
 const original = globalThis.fetch;
 t.after(() => { globalThis.fetch = original; });
 const requests=[];
 globalThis.fetch = async (url,init) => {
  requests.push([url,init]);
  return new Response(JSON.stringify(url.endsWith('/auth/v1/user') ? {id:'signed-in-user'} : {ok:false,error:'code_not_available'}),{status:200});
 };
 const response = await handler(new Request('https://clipbridge.duckdns.org/api/code-download',{
  method:'POST',headers:{authorization:'Bearer test-token'},body:JSON.stringify({shareId:'12345678-1234-1234-1234-123456789012',objectKey:'another/users/file'}),
 }));
 assert.equal(response.status,403);
 assert.deepEqual(JSON.parse(requests[1][1].body),{p_action:'download',p_share_id:'12345678-1234-1234-1234-123456789012'});
});
