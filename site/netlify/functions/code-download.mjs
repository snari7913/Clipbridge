import { createR2Client, requiredR2Config, signDownload } from './file-transfer-core.mjs';
const url = 'https://mlhnaizofrknrydaxpuo.supabase.co';
const key = 'sb_publishable_PyeNPMJ28i0t-8iBhcvTAQ_T1Hgin5K';
const origins = new Set(['https://clipbridge.duckdns.org','https://tauri.localhost','http://tauri.localhost','tauri://localhost']);
export default async function handler(request) {
 const origin = request.headers.get('origin');
 const headers = {'content-type':'application/json','cache-control':'no-store','vary':'Origin'};
 if (origin && !origins.has(origin)) return new Response('{}', {status:403,headers});
 if (origin) Object.assign(headers, {'access-control-allow-origin':origin,'access-control-allow-headers':'authorization, content-type','access-control-allow-methods':'POST, OPTIONS'});
 const json = (body, status=200) => new Response(JSON.stringify(body),{status,headers});
 if (request.method === 'OPTIONS') return new Response(null,{status:204,headers});
 if (request.method !== 'POST') return json({error:'method_not_allowed'},405);
 const token = request.headers.get('authorization');
 if (!token?.startsWith('Bearer ')) return json({error:'unauthorized'},401);
 try {
  const raw = await request.text();
  if (raw.length > 1024) return json({error:'invalid_request'},400);
  const {shareId} = JSON.parse(raw);
  if (!/^[a-f0-9-]{36}$/i.test(shareId || '')) return json({error:'invalid_request'},400);
  const authHeaders = {apikey:key,authorization:token,'content-type':'application/json'};
  const user = await fetch(`${url}/auth/v1/user`,{headers:authHeaders,signal:AbortSignal.timeout(10000)});
  if (!user.ok) return json({error:'unauthorized'},401);
  const response = await fetch(`${url}/rest/v1/rpc/code_transfer_action`,{method:'POST',headers:authHeaders,body:JSON.stringify({p_action:'download',p_share_id:shareId}),signal:AbortSignal.timeout(10000)});
  if (!response.ok) return json({error:'unavailable'},403);
  const data = await response.json();
  if (!data.ok) return json({error:'unavailable'},403);
  const config = requiredR2Config(process.env);
  const downloadUrl = await signDownload({client:createR2Client(config),bucket:config.bucket,objectKey:data.objectKey,fileName:data.fileName});
  return json({url:downloadUrl});
 } catch { return json({error:'download_failed'},503); }
}
export const config = { path:'/api/code-download' };
